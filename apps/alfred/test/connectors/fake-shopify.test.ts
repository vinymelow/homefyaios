/**
 * A Shopify FALSA DE REDE (ADR-037, T-306), de verdade: um servidor HTTP em loopback, o MESMO leitor e o MESMO escritor falando
 * com ele, e um segundo servidor fazendo o papel do `alfred-api` para receber o webhook assinado.
 *
 *   INV-013  a falsa só existe em desenvolvimento e teste: a configuração a recusa com conectores reais e fora de `local`;
 *            `SHOPIFY_FAKE_URL` é recusada com `CONNECTORS_MODE=real`;
 *   INV-001  o app de leitura não escreve, nem pela rede;
 *   INV-007  o webhook que a loja entrega passa pelo MESMO verificador e pelo MESMO tradutor que o `alfred-api` usa.
 * O que importa para o M3: o que um processo escreve é o que o outro lê.
 */
import { createServer, type IncomingHttpHeaders, type Server } from 'node:http';
import type { AddressInfo } from 'node:net';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { ConfigError, loadFakeShopifyConfig, loadSchedulerConfig } from '../../src/config';
import { createShopifyReader } from '../../src/connectors/shopify/client';
import {
  FAKE_ACCESS_TOKEN,
  FAKE_SHOP_DOMAIN,
  FAKE_WRITE_TOKEN,
  productGid,
} from '../../src/connectors/shopify/fake';
import { createRemoteFetch, parseFakeShopifyUrl } from '../../src/connectors/shopify/fake/remote';
import {
  isInternalAddress,
  startFakeShopifyService,
  type FakeShopifyService,
} from '../../src/connectors/shopify/fake/service';
import { createShopifyReaderFor } from '../../src/connectors/shopify';
import { mapWebhook, verifyWebhookSignature } from '../../src/connectors/shopify/webhook';
import { createShopifyWriter } from '../../src/connectors/shopify/writer';
import { captureLogger } from '../helpers';

// Montados em tempo de execução: o varredor de segredos (INV-008) barra literal com cara de credencial, até em teste.
const SECRET = ['segredo', 'da', 'loja', 'falsa', 'nos', 'testes', 'xyz'].join('-');
const LONG_SECRET = 's'.repeat(24);

/** Um `alfred-api` de mentira: só guarda o que a loja entregou. */
async function startReceiver(): Promise<{
  url: string;
  received: { path: string; headers: IncomingHttpHeaders; body: string }[];
  close: () => Promise<void>;
}> {
  const received: { path: string; headers: IncomingHttpHeaders; body: string }[] = [];
  const http: Server = createServer((req, res) => {
    const chunks: Buffer[] = [];
    req.on('data', (c: Buffer) => chunks.push(c));
    req.on('end', () => {
      received.push({
        path: req.url ?? '',
        headers: req.headers,
        body: Buffer.concat(chunks).toString('utf8'),
      });
      res.writeHead(200, { 'content-type': 'application/json' }).end('{}');
    });
  });
  await new Promise<void>((resolve) => http.listen(0, '127.0.0.1', resolve));
  const { port } = http.address() as AddressInfo;
  return {
    url: `http://127.0.0.1:${port}`,
    received,
    close: () =>
      new Promise<void>((resolve) => {
        http.close(() => resolve());
        http.closeAllConnections();
      }),
  };
}

const writerOf = (service: FakeShopifyService, token = FAKE_WRITE_TOKEN) =>
  createShopifyWriter({
    shopDomain: FAKE_SHOP_DOMAIN,
    accessToken: token,
    mode: 'fake',
    fetch: createRemoteFetch(service.url),
  });
const readerOf = (service: FakeShopifyService) =>
  createShopifyReader({
    shopDomain: FAKE_SHOP_DOMAIN,
    accessToken: FAKE_ACCESS_TOKEN,
    mode: 'fake',
    fetch: createRemoteFetch(service.url),
  });

const pendingGid = (service: FakeShopifyService): string => {
  const found = service.server.store.list().find((p) => p.descriptionHtml === '');
  if (!found) throw new Error('a fixture não tem produto sem HTML');
  return productGid(found.numericId);
};

describe('a loja falsa de rede: dois clientes, a mesma loja', () => {
  let service: FakeShopifyService;
  beforeEach(async () => {
    service = await startFakeShopifyService();
  });
  afterEach(async () => {
    await service.close();
  });

  it('o leitor lê os 68 produtos pela rede, com os números da fixture', async () => {
    const reader = readerOf(service);
    const all: string[] = [];
    for await (const product of reader.products()) all.push(product.gid);
    expect(all).toHaveLength(68);
    expect(service.server.store.counts()).toMatchObject({ total: 68, withoutHtml: 26 });
  });

  it('o que o escritor grava, OUTRO leitor (outro "processo") enxerga na hora', async () => {
    const gid = pendingGid(service);
    const before = await readerOf(service).product(gid);
    expect(before?.hasHtml).toBe(false);

    await writerOf(service).updateProductContent({
      gid,
      descriptionHtml: '<section><p>Escrito pelo executor.</p></section>',
      seo: { title: 'SEO do executor' },
    });

    const another = readerOf(service); // um leitor novo, sem nada em comum com o escritor além da loja
    const after = await another.product(gid);
    expect(after?.hasHtml).toBe(true);
    expect(after?.snapshot.descriptionHtml).toBe(
      '<section><p>Escrito pelo executor.</p></section>',
    );
    expect(after?.snapshot.seo.title).toBe('SEO do executor');
  });

  it('o app de LEITURA não escreve, nem pela rede (access_denied, a loja não muda)', async () => {
    const gid = pendingGid(service);
    await expect(
      writerOf(service, FAKE_ACCESS_TOKEN).updateProductContent({
        gid,
        descriptionHtml: '<p>x</p>',
      }),
    ).rejects.toMatchObject({ code: 'shopify.access_denied' });
    expect((await readerOf(service).product(gid))?.hasHtml).toBe(false);
  });

  it('o escritor confere o app pela rede: write_products e nenhum outro escopo de escrita', async () => {
    const info = await writerOf(service).shop();
    expect(info.scopes).toContain('write_products');
    service.server.store.writeScopes.push('write_themes');
    await expect(writerOf(service).shop()).rejects.toMatchObject({
      code: 'shopify.token_too_powerful',
    });
  });

  it('o registro de requisições diz o que a loja recebeu, por quem, sem o valor do token', async () => {
    const gid = pendingGid(service);
    await readerOf(service).product(gid);
    await writerOf(service).updateProductContent({ gid, descriptionHtml: '<p>x</p>' });

    const response = await fetch(`${service.url}/__fake/requests`);
    const log = (await response.json()) as {
      kind: string | null;
      tokenKind: string | null;
      fields: string[];
    }[];
    expect(log.map((r) => [r.kind, r.tokenKind, r.fields])).toEqual([
      ['query', 'read', ['product']],
      ['mutation', 'write', ['productUpdate']],
    ]);
    expect(JSON.stringify(log)).not.toContain(FAKE_WRITE_TOKEN);
  });

  it('consulta o produto como está e a contagem da loja', async () => {
    const gid = pendingGid(service);
    const numericId = Number(gid.split('/').pop());
    const product = (await (await fetch(`${service.url}/__fake/products/${numericId}`)).json()) as {
      descriptionHtml: string;
    };
    expect(product.descriptionHtml).toBe('');
    const counts = (await (await fetch(`${service.url}/__fake/counts`)).json()) as {
      total: number;
    };
    expect(counts.total).toBe(68);
    expect((await fetch(`${service.url}/__fake/products/999999999`)).status).toBe(404);
  });

  it('o "dono no admin" edita sem passar pelo conector, e o outro leitor vê; edição inválida é 422', async () => {
    const gid = pendingGid(service);
    const numericId = Number(gid.split('/').pop());
    const edit = await fetch(`${service.url}/__fake/products/${numericId}`, {
      method: 'POST',
      body: JSON.stringify({ descriptionHtml: '<p>editado à mão</p>', seoTitle: 'à mão' }),
    });
    expect(edit.status).toBe(200);
    expect((await readerOf(service).product(gid))?.snapshot.descriptionHtml).toBe(
      '<p>editado à mão</p>',
    );
    const invalid = await fetch(`${service.url}/__fake/products/${numericId}`, {
      method: 'POST',
      body: JSON.stringify({ preco: 1 }),
    });
    expect(invalid.status).toBe(422);
  });

  it('GET /healthz responde ok; o resto é 404', async () => {
    expect((await fetch(`${service.url}/healthz`)).status).toBe(200);
    expect((await fetch(`${service.url}/qualquer-coisa`)).status).toBe(404);
  });
});

describe('a loja avisa o Alfred como a Shopify avisa (webhook assinado)', () => {
  let receiver: Awaited<ReturnType<typeof startReceiver>>;
  let service: FakeShopifyService;
  beforeEach(async () => {
    receiver = await startReceiver();
    service = await startFakeShopifyService({ webhook: { url: receiver.url, secret: SECRET } });
  });
  afterEach(async () => {
    await service.close();
    await receiver.close();
  });

  it('depois de uma escrita entrega `products/update` com HMAC válido, no formato que o Alfred traduz', async () => {
    const gid = pendingGid(service);
    await writerOf(service).updateProductContent({ gid, descriptionHtml: '<p>x</p>' });
    await service.idle();

    expect(receiver.received).toHaveLength(1);
    const delivery = receiver.received[0]!;
    expect(delivery.path).toBe('/webhooks/shopify/products-update');
    expect(delivery.headers['x-shopify-topic']).toBe('products/update');
    expect(delivery.headers['x-shopify-shop-domain']).toBe(FAKE_SHOP_DOMAIN);
    expect(delivery.headers['x-shopify-webhook-id']).toMatch(/^[0-9a-f-]{36}$/);

    // O MESMO verificador e o MESMO tradutor do alfred-api.
    expect(
      verifyWebhookSignature(
        Buffer.from(delivery.body),
        String(delivery.headers['x-shopify-hmac-sha256']),
        SECRET,
      ),
    ).toBe(true);
    expect(
      verifyWebhookSignature(
        Buffer.from(delivery.body),
        String(delivery.headers['x-shopify-hmac-sha256']),
        'outro-segredo',
      ),
    ).toBe(false);
    const mapped = mapWebhook(
      'products-update',
      JSON.parse(delivery.body) as unknown,
      String(delivery.headers['x-shopify-webhook-id']),
    );
    expect(mapped).toMatchObject({
      kind: 'event',
      type: 'shopify.product.updated',
      subject: { type: 'product', id: gid },
    });
    expect(service.deliveries).toEqual([{ at: expect.any(String), productGid: gid, status: 200 }]);
  });

  it('a edição "no admin" também avisa; uma leitura e uma escrita recusada NÃO avisam', async () => {
    const gid = pendingGid(service);
    const numericId = Number(gid.split('/').pop());
    await readerOf(service).product(gid);
    await writerOf(service, FAKE_ACCESS_TOKEN)
      .updateProductContent({ gid, descriptionHtml: '<p>x</p>' })
      .catch(() => undefined);
    await service.idle();
    expect(receiver.received).toHaveLength(0);

    await fetch(`${service.url}/__fake/products/${numericId}`, {
      method: 'POST',
      body: JSON.stringify({ title: 'Novo título' }),
    });
    await service.idle();
    expect(receiver.received).toHaveLength(1);
  });
});

describe('o webhook nunca quebra a escrita', () => {
  it('com o Alfred fora do ar, a escrita funciona e a entrega fica registrada como não feita', async () => {
    const log = captureLogger();
    const service = await startFakeShopifyService({
      webhook: { url: 'http://127.0.0.1:9', secret: SECRET }, // nada escuta na porta 9
      logger: log,
    });
    try {
      const gid = pendingGid(service);
      await writerOf(service).updateProductContent({ gid, descriptionHtml: '<p>x</p>' });
      await service.idle();
      expect((await readerOf(service).product(gid))?.hasHtml).toBe(true);
      expect(service.deliveries.map((d) => d.status)).toEqual([null]);
      expect(log.entries.some((e) => e.level === 'warn')).toBe(true);
      expect(JSON.stringify(log.entries)).not.toContain(SECRET);
    } finally {
      await service.close();
    }
  });
});

describe('a loja falsa só atende a rede interna', () => {
  it.each([
    ['127.0.0.1', true],
    ['::1', true],
    ['::ffff:127.0.0.1', true],
    ['10.1.2.3', true],
    ['172.16.0.9', true],
    ['172.31.255.1', true],
    ['192.168.0.10', true],
    ['169.254.1.1', true],
    ['fd12:3456::1', true],
    ['fe80::1', true],
    ['172.32.0.1', false],
    ['172.15.0.1', false],
    ['8.8.8.8', false],
    ['203.0.113.7', false],
    ['2001:db8::1', false],
    [undefined, false],
  ])('%s → %s', (address, expected) => {
    expect(isInternalAddress(address)).toBe(expected);
  });
});

describe('SHOPIFY_FAKE_URL e a configuração (INV-013)', () => {
  it('parseFakeShopifyUrl aceita http://host:porta e recusa credencial, caminho, https e lixo', () => {
    expect(parseFakeShopifyUrl('http://fake-shopify:4010').origin).toBe('http://fake-shopify:4010');
    for (const bad of [
      'https://fake-shopify:4010',
      'http://user:senha@fake-shopify:4010',
      'http://fake-shopify:4010/admin',
      'http://fake-shopify:4010/?a=1',
      'fake-shopify:4010',
      'não é uma url',
    ]) {
      expect(() => parseFakeShopifyUrl(bad), bad).toThrow();
    }
  });

  it('o agendador aceita SHOPIFY_FAKE_URL em modo fake e a fábrica monta o leitor de rede', async () => {
    const service = await startFakeShopifyService();
    try {
      const config = loadSchedulerConfig({
        NODE_ENV: 'test',
        DATABASE_URL: 'postgres://u:p@localhost:5432/db',
        SHOPIFY_FAKE_URL: service.url,
      });
      expect(config.shopify).toEqual({ mode: 'fake', fakeUrl: service.url });
      const reader = createShopifyReaderFor(config.shopify, {
        pageSize: 25,
        logger: captureLogger(),
      });
      expect((await reader.shop()).domain).toBe(FAKE_SHOP_DOMAIN);
    } finally {
      await service.close();
    }
  });

  it('com conectores reais a variável é um erro de montagem', () => {
    expect(() =>
      loadSchedulerConfig({
        NODE_ENV: 'production',
        ALFRED_ENV: 'staging',
        CONNECTORS_MODE: 'real',
        DATABASE_URL: 'postgres://u:p@localhost:5432/db',
        SHOPIFY_SHOP_DOMAIN: 'loja.myshopify.com',
        SHOPIFY_API_VERSION: '2026-10',
        SHOPIFY_TOKEN_READ: 'token-de-leitura-qualquer',
        SHOPIFY_FAKE_URL: 'http://fake-shopify:4010',
      }),
    ).toThrow(/SHOPIFY_FAKE_URL só vale com CONNECTORS_MODE=fake/);
  });

  it('uma URL inválida derruba a configuração, sem repetir o valor', () => {
    try {
      loadSchedulerConfig({
        NODE_ENV: 'test',
        DATABASE_URL: 'postgres://u:p@localhost:5432/db',
        SHOPIFY_FAKE_URL: 'https://x:y@evil.example.com/segredo',
      });
      expect.unreachable();
    } catch (error) {
      expect(error).toBeInstanceOf(ConfigError);
      expect((error as ConfigError).message).toContain('SHOPIFY_FAKE_URL');
      expect((error as ConfigError).message).not.toContain('evil.example.com');
    }
  });
});

describe('loadFakeShopifyConfig', () => {
  it('padrões de desenvolvimento: 127.0.0.1:4010, sem entrega de webhook', () => {
    expect(loadFakeShopifyConfig({ NODE_ENV: 'development' })).toMatchObject({
      env: 'local',
      host: '127.0.0.1',
      port: 4010,
      webhook: null,
    });
  });

  it('lê porta, host e o destino do webhook', () => {
    const config = loadFakeShopifyConfig({
      NODE_ENV: 'development',
      HOST: '0.0.0.0',
      PORT: '4999',
      FAKE_SHOPIFY_WEBHOOK_URL: 'http://alfred-api:3001',
      FAKE_SHOPIFY_WEBHOOK_SECRET: LONG_SECRET,
    });
    expect(config).toMatchObject({
      host: '0.0.0.0',
      port: 4999,
      webhook: { url: 'http://alfred-api:3001', secret: LONG_SECRET },
    });
  });

  it.each([
    [{ CONNECTORS_MODE: 'real' }, /só roda com CONNECTORS_MODE=fake/],
    [{ ALFRED_ENV: 'staging', NODE_ENV: 'production' }, /só roda com ALFRED_ENV=local/],
    [{ ALFRED_ENV: 'production', NODE_ENV: 'production' }, /só roda com ALFRED_ENV=local/],
    [{ PORT: '0' }, /PORT deve ser um inteiro/],
    [{ FAKE_SHOPIFY_WEBHOOK_URL: 'http://alfred-api:3001' }, /vêm juntas/],
    [{ FAKE_SHOPIFY_WEBHOOK_SECRET: LONG_SECRET }, /vêm juntas/],
    [
      {
        FAKE_SHOPIFY_WEBHOOK_URL: 'ftp://alfred-api',
        FAKE_SHOPIFY_WEBHOOK_SECRET: LONG_SECRET,
      },
      /FAKE_SHOPIFY_WEBHOOK_URL deve ser a origem/,
    ],
    [
      {
        FAKE_SHOPIFY_WEBHOOK_URL: 'http://alfred-api:3001',
        FAKE_SHOPIFY_WEBHOOK_SECRET: 'curto',
      },
      /ao menos 16 caracteres/,
    ],
    [
      { META_MCP_TOKEN_WRITE: 'x' },
      /credencial de escrita no ambiente do fake-shopify \(INV-001\)/,
    ],
  ])('recusa %o', (env, pattern) => {
    expect(() => loadFakeShopifyConfig({ NODE_ENV: 'development', ...env })).toThrow(pattern);
  });
});
