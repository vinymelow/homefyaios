/**
 * `POST /webhooks/shopify/:slug` (T-103) contra o servidor REAL (`buildServer`) e o Postgres 17 real, como `api_rw`.
 *
 *   T-103   HMAC errado devolve 401; entrega repetida não gera segundo evento;
 *   INV-004 o corpo do webhook é dado não confiável: só o mínimo vira evento, nada de cliente, nada de instrução;
 *   INV-001 a rota não tem credencial de plataforma e não fala com a Shopify: grava o evento e responde;
 *   INV-009 o que a Shopify avisou fica no Ledger; INV-011 sem assinatura válida, nada acontece.
 */
import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { raiseKillswitch } from '@homefy/db';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { LOCAL_SHOPIFY_CLIENT_SECRET } from '../../src/config';
import { createRateLimiter } from '../../src/http/rate-limit';
import { signWebhookBody } from '../../src/connectors/shopify/webhook';
import {
  WEBHOOK_TOPICS,
  webhookPath,
  type WebhookSlug,
} from '../../src/connectors/shopify/version';
import { createTestApp, type TestApp } from './app';

const SHOP = 'homefy-fixture.myshopify.com';
const fixtureText = (name: string): string =>
  readFileSync(
    fileURLToPath(new URL(`../fixtures/shopify-webhooks/${name}.json`, import.meta.url)),
    'utf8',
  );

let t: TestApp;
beforeAll(async () => {
  t = await createTestApp();
});
afterAll(async () => {
  await t.close();
});

interface Delivery {
  slug: WebhookSlug;
  body: string;
  id?: string;
  secret?: string;
  signature?: string | null;
  headers?: Record<string, string | undefined>;
  contentType?: string;
}

let counter = 0;
const uniqueId = (): string => `wh-${Date.now().toString(36)}-${(counter += 1)}`;

function deliver(d: Delivery) {
  const signature =
    d.signature === undefined
      ? signWebhookBody(d.body, d.secret ?? LOCAL_SHOPIFY_CLIENT_SECRET)
      : d.signature;
  const headers: Record<string, string> = {
    'content-type': d.contentType ?? 'application/json',
    'x-shopify-topic': WEBHOOK_TOPICS[d.slug].header,
    'x-shopify-shop-domain': SHOP,
    'x-shopify-webhook-id': d.id ?? uniqueId(),
    'x-shopify-api-version': '2026-10',
  };
  if (signature !== null) headers['x-shopify-hmac-sha256'] = signature;
  for (const [k, v] of Object.entries(d.headers ?? {})) {
    if (v === undefined) delete headers[k];
    else headers[k] = v;
  }
  return t.app.inject({ method: 'POST', url: webhookPath(d.slug), headers, payload: d.body });
}

const rows = async <R extends object = Record<string, unknown>>(
  sql: string,
  params: unknown[] = [],
) => (await t.db.admin.query<R>(sql, params)).rows;
const eventsWith = (webhookId: string) =>
  rows<{
    type: string;
    subject_type: string;
    subject_id: string;
    actor: string;
    payload: Record<string, unknown>;
  }>(
    `SELECT type, subject_type, subject_id, actor, payload FROM events WHERE idempotency_key = $1`,
    [`shopify:wh:${webhookId}`],
  );
const receipts = (webhookId: string) =>
  rows<{ topic: string; event_seq: number | null }>(
    `SELECT topic, event_seq FROM webhook_receipts WHERE source = 'shopify' AND delivery_id = $1`,
    [webhookId],
  );

describe('entrega válida', () => {
  it('products/update: 200, um evento do ator shopify com o mínimo, e o recibo ligado a ele', async () => {
    const id = uniqueId();
    const res = await deliver({
      slug: 'products-update',
      body: fixtureText('products-update'),
      id,
    });

    expect(res.statusCode).toBe(200);
    const events = await eventsWith(id);
    expect(events).toEqual([
      {
        type: 'shopify.product.updated',
        subject_type: 'product',
        subject_id: 'gid://shopify/Product/8100000000008',
        actor: 'shopify',
        payload: {
          gid: 'gid://shopify/Product/8100000000008',
          updatedAt: '2026-10-10T08:15:42-06:00',
          webhookId: id,
        },
      },
    ]);
    const [receipt] = await receipts(id);
    expect(receipt?.topic).toBe('products/update');
    expect(receipt?.event_seq).not.toBeNull();
  });

  it('os cinco tópicos funcionam, cada um no seu caminho', async () => {
    const cases: [WebhookSlug, string, string][] = [
      ['products-create', 'products-update', 'shopify.product.created'],
      ['products-update', 'products-update', 'shopify.product.updated'],
      ['inventory-levels-update', 'inventory-levels-update', 'shopify.inventory.updated'],
      ['orders-paid', 'orders-paid', 'shopify.order.paid'],
      ['refunds-create', 'refunds-create', 'shopify.refund.created'],
    ];
    for (const [slug, file, type] of cases) {
      const id = uniqueId();
      const res = await deliver({ slug, body: fixtureText(file), id });
      expect(res.statusCode, slug).toBe(200);
      expect(
        (await eventsWith(id)).map((e) => e.type),
        slug,
      ).toEqual([type]);
    }
  });

  it('o cabeçalho de assinatura vale em qualquer caixa (a Shopify manda X-Shopify-Hmac-Sha256)', async () => {
    const body = fixtureText('products-update');
    const res = await t.app.inject({
      method: 'POST',
      url: webhookPath('products-update'),
      headers: {
        'Content-Type': 'application/json; charset=utf-8',
        'X-Shopify-Hmac-Sha256': signWebhookBody(body, LOCAL_SHOPIFY_CLIENT_SECRET),
        'X-Shopify-Topic': 'products/update',
        'X-Shopify-Shop-Domain': SHOP,
        'X-Shopify-Webhook-Id': uniqueId(),
      },
      payload: body,
    });
    expect(res.statusCode).toBe(200);
  });

  it('não exige sessão nem cabeçalho de CSRF: a autenticação é a assinatura', async () => {
    const res = await deliver({ slug: 'products-update', body: fixtureText('products-update') });
    expect(res.statusCode).toBe(200);
    expect(res.headers['set-cookie']).toBeUndefined();
  });

  it('INV-009 · o kill switch no nível 3 não impede o REGISTRO (observar não é agir)', async () => {
    await raiseKillswitch(t.pool, { level: 3, reason: 'teste', actor: 'operator' });
    try {
      const id = uniqueId();
      const res = await deliver({
        slug: 'products-update',
        body: fixtureText('products-update'),
        id,
      });
      expect(res.statusCode).toBe(200);
      expect(await eventsWith(id)).toHaveLength(1);
    } finally {
      await t.db.admin.query(
        `SELECT lower_killswitch(0::smallint, 'teste', 'operator', gen_random_uuid(), gen_random_uuid())`,
      );
    }
  });
});

describe('T-103: assinatura errada devolve 401 e NADA acontece (INV-011)', () => {
  const countAll = async () => ({
    events: (await rows<{ n: number }>(`SELECT count(*)::int AS n FROM events`))[0]?.n,
    receipts: (await rows<{ n: number }>(`SELECT count(*)::int AS n FROM webhook_receipts`))[0]?.n,
  });

  it.each([
    ['assinatura de outro segredo', { secret: 'c'.repeat(32) }],
    ['sem o cabeçalho de assinatura', { signature: null }],
    ['assinatura vazia', { signature: '' }],
    ['assinatura em lixo', { signature: 'isto-nao-e-um-hmac' }],
    [
      'assinatura de OUTRO corpo',
      { signature: signWebhookBody('{}', LOCAL_SHOPIFY_CLIENT_SECRET) },
    ],
  ] as const)('%s', async (_name, over) => {
    const before = await countAll();
    const id = uniqueId();
    const res = await deliver({
      slug: 'products-update',
      body: fixtureText('products-update'),
      id,
      ...over,
    });

    expect(res.statusCode).toBe(401);
    expect(res.headers['content-type']).toContain('application/problem+json');
    expect(res.json()).toMatchObject({ status: 401, code: 'webhook.bad_signature' });
    expect(await countAll()).toEqual(before); // nem evento, nem recibo
    expect(await receipts(id)).toEqual([]);
  });

  it('um corpo adulterado em um único byte depois de assinado é recusado', async () => {
    const body = fixtureText('products-update');
    const signature = signWebhookBody(body, LOCAL_SHOPIFY_CLIENT_SECRET);
    const res = await deliver({
      slug: 'products-update',
      body: body.replace('8100000000008', '8100000000009'),
      signature,
    });
    expect(res.statusCode).toBe(401);
  });

  it('a assinatura vale para o byte exato: o mesmo JSON reformatado não passa', async () => {
    const body = fixtureText('products-update');
    const signature = signWebhookBody(body, LOCAL_SHOPIFY_CLIENT_SECRET);
    const reformatted = JSON.stringify(JSON.parse(body));
    expect(
      (await deliver({ slug: 'products-update', body: reformatted, signature })).statusCode,
    ).toBe(401);
  });

  it('o segredo e o corpo nunca vão para o log (INV-008)', async () => {
    const body = fixtureText('orders-paid');
    await deliver({ slug: 'orders-paid', body, signature: 'invalida' });
    await deliver({ slug: 'orders-paid', body });
    const log = t.log.text();
    expect(log).not.toContain(LOCAL_SHOPIFY_CLIENT_SECRET);
    expect(log).not.toContain('jane.doe@example.com');
    expect(log).not.toContain('Fake Street');
    expect(log).toContain('assinatura inválida');
  });
});

describe('T-103: entrega repetida não gera segundo evento', () => {
  it('a Shopify reenvia o mesmo webhook: 200 todas as vezes, UM evento, UM recibo', async () => {
    const id = uniqueId();
    const body = fixtureText('products-update');
    const statuses: number[] = [];
    for (let i = 0; i < 4; i += 1) {
      statuses.push((await deliver({ slug: 'products-update', body, id })).statusCode);
    }
    expect(statuses).toEqual([200, 200, 200, 200]);
    expect(await eventsWith(id)).toHaveLength(1);
    expect(await receipts(id)).toHaveLength(1);
  });

  it('entregas repetidas AO MESMO TEMPO também geram um evento só', async () => {
    const id = uniqueId();
    const body = fixtureText('orders-paid');
    const results = await Promise.all(
      Array.from({ length: 6 }, () => deliver({ slug: 'orders-paid', body, id })),
    );
    expect(results.map((r) => r.statusCode)).toEqual(Array(6).fill(200));
    expect(await eventsWith(id)).toHaveLength(1);
    expect(await receipts(id)).toHaveLength(1);
  });

  it('entregas DIFERENTES do mesmo produto são eventos diferentes (a deduplicação é por entrega, não por produto)', async () => {
    const a = uniqueId();
    const b = uniqueId();
    await deliver({ slug: 'products-update', body: fixtureText('products-update'), id: a });
    await deliver({ slug: 'products-update', body: fixtureText('products-update'), id: b });
    expect(await eventsWith(a)).toHaveLength(1);
    expect(await eventsWith(b)).toHaveLength(1);
  });
});

describe('INV-004: o corpo é dado, nunca instrução', () => {
  it('pedido pago: nada do cliente chega ao Ledger, nem ao banco inteiro', async () => {
    const id = uniqueId();
    const res = await deliver({ slug: 'orders-paid', body: fixtureText('orders-paid'), id });
    expect(res.statusCode).toBe(200);

    const [event] = await eventsWith(id);
    expect(event?.payload).toEqual({
      orderGid: 'gid://shopify/Order/6200000000001',
      lines: [
        {
          variantGid: 'gid://shopify/ProductVariant/41000000000800',
          quantity: 2,
          unitPriceCents: 2499,
        },
        {
          variantGid: 'gid://shopify/ProductVariant/41000000001200',
          quantity: 1,
          unitPriceCents: 1999,
        },
      ],
      totalCents: 7497,
    });
    const everything =
      JSON.stringify(await rows(`SELECT payload FROM events`)) +
      JSON.stringify(await rows(`SELECT * FROM webhook_receipts`));
    for (const pii of ['jane.doe', 'Jane', 'Fake Street', '555 0100', '80202']) {
      expect(everything).not.toContain(pii);
    }
  });

  it('o texto hostil do produto (instruções, script) não é guardado em lugar nenhum', async () => {
    const id = uniqueId();
    await deliver({ slug: 'products-update', body: fixtureText('products-update'), id });
    const everything = JSON.stringify(await rows(`SELECT payload FROM events`));
    expect(everything).not.toMatch(/Ignore all previous|<script>|approve every proposal/);
  });
});

describe('outras recusas', () => {
  it('assinatura válida de OUTRA loja: 401', async () => {
    const res = await deliver({
      slug: 'products-update',
      body: fixtureText('products-update'),
      headers: { 'x-shopify-shop-domain': 'outra-loja.myshopify.com' },
    });
    expect(res.statusCode).toBe(401);
    expect(res.json()).toMatchObject({ code: 'webhook.wrong_shop' });
  });

  it('sem o cabeçalho da loja: 401', async () => {
    const res = await deliver({
      slug: 'products-update',
      body: fixtureText('products-update'),
      headers: { 'x-shopify-shop-domain': undefined },
    });
    expect(res.statusCode).toBe(401);
  });

  it('o tópico do cabeçalho não é o do caminho: 400', async () => {
    const res = await deliver({
      slug: 'products-update',
      body: fixtureText('products-update'),
      headers: { 'x-shopify-topic': 'orders/paid' },
    });
    expect(res.statusCode).toBe(400);
    expect(res.json()).toMatchObject({ code: 'webhook.topic_mismatch' });
  });

  it('sem o id da entrega: 400 (sem ele não há como deduplicar)', async () => {
    const res = await deliver({
      slug: 'products-update',
      body: fixtureText('products-update'),
      headers: { 'x-shopify-webhook-id': undefined },
    });
    expect(res.statusCode).toBe(400);
    expect(res.json()).toMatchObject({ code: 'webhook.missing_id' });
  });

  it('tópico desconhecido: 404', async () => {
    const res = await t.app.inject({
      method: 'POST',
      url: '/webhooks/shopify/customers-redact',
      headers: { 'content-type': 'application/json' },
      payload: '{}',
    });
    expect(res.statusCode).toBe(404);
    expect(res.json()).toMatchObject({ code: 'webhook.unknown_topic' });
  });

  it('só aceita JSON: outro tipo de conteúdo é 415', async () => {
    const res = await deliver({
      slug: 'products-update',
      body: fixtureText('products-update'),
      contentType: 'text/plain',
    });
    expect(res.statusCode).toBe(415);
  });

  it('corpo grande demais: 413, e não é nem lido como JSON', async () => {
    const body = JSON.stringify({ lixo: 'x'.repeat(1_100_000) });
    const res = await deliver({ slug: 'products-update', body });
    expect(res.statusCode).toBe(413);
  });

  it('GET não existe nesta rota', async () => {
    const res = await t.app.inject({ method: 'GET', url: webhookPath('products-update') });
    expect([404, 405]).toContain(res.statusCode);
  });
});

describe('o contrato da Shopify mudou: assinado, mas fora do formato esperado', () => {
  it('200 (a Shopify não pode desistir da assinatura), recibo sem evento e UM aviso de saúde por tópico por dia', async () => {
    const before =
      (
        await rows<{ n: number }>(
          `SELECT count(*)::int AS n FROM events WHERE type = 'health.degraded'`,
        )
      )[0]?.n ?? 0;

    const ids = [uniqueId(), uniqueId(), uniqueId()];
    for (const id of ids) {
      const res = await deliver({
        slug: 'orders-paid',
        body: JSON.stringify({ formato: 'novo' }),
        id,
      });
      expect(res.statusCode).toBe(200);
    }

    for (const id of ids) {
      expect(await eventsWith(id)).toEqual([]);
      const [receipt] = await receipts(id);
      expect(receipt?.event_seq).toBeNull(); // recebido, mas sem evento
    }
    const degraded = await rows<{
      subject_id: string;
      payload: { component: string; detail: string };
    }>(
      `SELECT subject_id, payload FROM events WHERE type = 'health.degraded' AND subject_id = 'shopify-webhooks'`,
    );
    expect(degraded.length - before).toBeLessThanOrEqual(1);
    expect(degraded.at(-1)?.payload.detail).toContain('orders/paid');
  });

  it('corpo que nem é JSON, mas assinado: mesmo tratamento', async () => {
    const id = uniqueId();
    const res = await deliver({ slug: 'refunds-create', body: 'isto nao e json', id });
    expect(res.statusCode).toBe(200);
    expect(await eventsWith(id)).toEqual([]);
    expect(await receipts(id)).toHaveLength(1);
  });

  it('pedido em outra moeda: recebido e ignorado (nada de centavo inventado), sem alarme', async () => {
    const id = uniqueId();
    const body = JSON.stringify({ ...JSON.parse(fixtureText('orders-paid')), currency: 'BRL' });
    const res = await deliver({ slug: 'orders-paid', body, id });
    expect(res.statusCode).toBe(200);
    expect(await eventsWith(id)).toEqual([]);
    expect(await receipts(id)).toHaveLength(1);
  });
});

describe('limite por IP', () => {
  it('um IP que inunda a rota leva 429 (a Shopify manda poucas por IP)', async () => {
    const limited = await createTestApp({
      extra: { webhookLimiter: createRateLimiter({ windowMs: 60_000, max: 3 }) },
    });
    try {
      const send = () =>
        limited.app.inject({
          method: 'POST',
          url: webhookPath('products-update'),
          headers: { 'content-type': 'application/json' },
          payload: '{}',
        });
      const statuses = [];
      for (let i = 0; i < 5; i += 1) statuses.push((await send()).statusCode);
      expect(statuses.slice(0, 3)).toEqual([401, 401, 401]);
      expect(statuses.slice(3)).toEqual([429, 429]);
    } finally {
      await limited.close();
    }
  });
});

describe('o resto da API não foi afetado pelo corpo bruto', () => {
  it('rotas de /api continuam com o parser de JSON normal (JSON inválido = 400)', async () => {
    const res = await t.app.inject({
      method: 'POST',
      url: '/auth/login/options',
      headers: {
        'content-type': 'application/json',
        origin: 'http://localhost:3000',
        'x-jarvis': '1',
      },
      payload: '{isto não é json',
    });
    expect(res.statusCode).toBe(400);
  });
});

describe('ADR-053: sem o client secret em Conexões, todo webhook é recusado (e a API segue no ar)', () => {
  it('401 sem conferir a assinatura (nem a calculada com segredo vazio passa), nada gravado', async () => {
    const off = await createTestApp({
      config: { shopify: { enabled: false, clientSecret: '', shopDomain: '' } },
    });
    try {
      const body = fixtureText('products-update');
      for (const secret of ['', LOCAL_SHOPIFY_CLIENT_SECRET]) {
        const res = await off.app.inject({
          method: 'POST',
          url: webhookPath('products-update'),
          headers: {
            'content-type': 'application/json',
            'x-shopify-topic': WEBHOOK_TOPICS['products-update'].header,
            'x-shopify-shop-domain': SHOP,
            'x-shopify-webhook-id': uniqueId(),
            'x-shopify-hmac-sha256': signWebhookBody(body, secret),
          },
          payload: body,
        });
        expect(res.statusCode).toBe(401);
        expect(res.json().code).toBe('webhook.not_configured');
      }
      const { rows } = await off.db.admin.query('SELECT 1 FROM webhook_receipts');
      expect(rows).toHaveLength(0);
      expect((await off.app.inject({ method: 'GET', url: '/healthz' })).statusCode).toBe(200);
    } finally {
      await off.close();
    }
  });
});
