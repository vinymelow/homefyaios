/**
 * O token da Shopify por Client ID + Client secret (ADR-058; G-198; Q-27), contra a Shopify FALSA (que agora atende
 * `POST /admin/oauth/access_token`) e contra as fixtures escritas a partir da documentação.
 *
 *   INV-001  o token obtido de um app com escopo de escrita é recusado pelo leitor; o do app de escrita só escreve produtos;
 *   INV-004  resposta fora do formato é rejeitada, e o texto da Shopify nunca é repetido;
 *   INV-007  o formato da troca tem fixture e teste de contrato;
 *   INV-008  o secret e o token nunca aparecem em log nem em erro; o destino é fixo, sem redirecionamento.
 */
import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { describe, expect, it } from 'vitest';
import { createShopifyReader } from '../../src/connectors/shopify/client';
import { ShopifyError } from '../../src/connectors/shopify/errors';
import {
  FAKE_READ_CLIENT_ID,
  FAKE_READ_CLIENT_SECRET,
  FAKE_SHOP_DOMAIN,
  FAKE_TOKEN_TTL_SECONDS,
  FAKE_WRITE_CLIENT_ID,
  FAKE_WRITE_CLIENT_SECRET,
  FakeShopifyServer,
} from '../../src/connectors/shopify/fake';
import {
  createShopifyTokenProvider,
  DEFAULT_RENEW_BEFORE_MS,
  shopifyAuthSecrets,
  TOKEN_PATH,
  TokenGrantResponse,
  type ShopifyAuth,
} from '../../src/connectors/shopify/token';
import type { FetchApi } from '../../src/connectors/shopify/transport';
import { createShopifyWriter } from '../../src/connectors/shopify/writer';
import { captureLogger } from '../helpers';
import { VirtualClock } from './support';

const fixture = (name: string): unknown =>
  JSON.parse(
    readFileSync(
      fileURLToPath(new URL(`../fixtures/shopify-oauth/${name}.json`, import.meta.url)),
      'utf8',
    ),
  );

const READ_APP: ShopifyAuth = {
  kind: 'client_credentials',
  clientId: FAKE_READ_CLIENT_ID,
  clientSecret: FAKE_READ_CLIENT_SECRET,
};
const WRITE_APP: ShopifyAuth = {
  kind: 'client_credentials',
  clientId: FAKE_WRITE_CLIENT_ID,
  clientSecret: FAKE_WRITE_CLIENT_SECRET,
};

function rig(options: { ttlSeconds?: number; auth?: ShopifyAuth } = {}) {
  const clock = new VirtualClock();
  const log = captureLogger();
  const server = new FakeShopifyServer({
    now: clock.now,
    ...(options.ttlSeconds === undefined ? {} : { tokenTtlSeconds: options.ttlSeconds }),
  });
  const tokens = createShopifyTokenProvider({
    shopDomain: FAKE_SHOP_DOMAIN,
    auth: options.auth ?? READ_APP,
    fetch: server.fetch,
    now: clock.now,
    logger: log,
  });
  const reader = createShopifyReader({
    shopDomain: FAKE_SHOP_DOMAIN,
    tokens,
    mode: 'fake',
    fetch: server.fetch,
    initialBucket: server.bucket,
    now: clock.now,
    sleep: clock.sleep,
    logger: log,
  });
  return { clock, log, server, tokens, reader };
}

/** Tudo o que foi para o log e para o erro, num texto só. */
const everything = (log: ReturnType<typeof captureLogger>, error?: unknown): string =>
  JSON.stringify(log.entries) +
  (error instanceof Error
    ? `${error.message}|${error.stack ?? ''}|${JSON.stringify((error as ShopifyError).details ?? {})}|${String(error.cause ?? '')}`
    : '');

async function failure(promise: Promise<unknown>): Promise<ShopifyError> {
  try {
    await promise;
  } catch (error) {
    expect(error).toBeInstanceOf(ShopifyError);
    return error as ShopifyError;
  }
  throw new Error('esperava uma recusa');
}

describe('contrato da troca (fixtures escritas da documentação, INV-007)', () => {
  it('a resposta documentada passa no schema: access_token, scope, expires_in e nenhum refresh token', () => {
    const body = fixture('client-credentials-ok') as Record<string, unknown>;
    const parsed = TokenGrantResponse.parse(body);
    expect(parsed.expires_in).toBe(FAKE_TOKEN_TTL_SECONDS);
    expect(Object.keys(body).sort()).toEqual(['access_token', 'expires_in', 'scope']);
    expect(body).not.toHaveProperty('refresh_token');
  });

  it('a Shopify falsa responde com a mesma forma da fixture', async () => {
    const server = new FakeShopifyServer();
    const response = await server.fetch(`https://${FAKE_SHOP_DOMAIN}${TOKEN_PATH}`, {
      method: 'POST',
      headers: { 'content-type': 'application/x-www-form-urlencoded' },
      body: new URLSearchParams({
        grant_type: 'client_credentials',
        client_id: FAKE_READ_CLIENT_ID,
        client_secret: FAKE_READ_CLIENT_SECRET,
      }).toString(),
    });
    expect(response.status).toBe(200);
    const body = (await response.json()) as Record<string, unknown>;
    expect(Object.keys(body).sort()).toEqual(
      Object.keys(fixture('client-credentials-ok') as object).sort(),
    );
    expect(TokenGrantResponse.safeParse(body).success).toBe(true);
  });

  it('o pedido sai como a documentação pede: POST, formulário, os três campos e nada mais', async () => {
    const seen: { url: string; method?: string; type?: string; body?: string }[] = [];
    const fetch: FetchApi = (url, init = {}) => {
      seen.push({
        url,
        ...(init.method === undefined ? {} : { method: init.method }),
        type: new Headers(init.headers as Record<string, string>).get('content-type') ?? '',
        ...(init.body === undefined ? {} : { body: init.body }),
      });
      return Promise.resolve(Response.json(fixture('client-credentials-ok')));
    };
    const tokens = createShopifyTokenProvider({
      shopDomain: 'homefy.myshopify.com',
      auth: READ_APP,
      fetch,
    });
    await tokens.get();
    expect(seen).toHaveLength(1);
    expect(seen[0]?.url).toBe('https://homefy.myshopify.com/admin/oauth/access_token');
    expect(seen[0]?.method).toBe('POST');
    expect(seen[0]?.type).toBe('application/x-www-form-urlencoded');
    expect(Object.fromEntries(new URLSearchParams(seen[0]?.body))).toEqual({
      grant_type: 'client_credentials',
      client_id: FAKE_READ_CLIENT_ID,
      client_secret: FAKE_READ_CLIENT_SECRET,
    });
  });
});

describe('o provedor: memória, uma troca por vez, renovação', () => {
  it('token fixo: devolve o mesmo valor, sem rede, e não há o que renovar', async () => {
    const tokens = createShopifyTokenProvider({
      shopDomain: FAKE_SHOP_DOMAIN,
      auth: { kind: 'static', token: 'shpat_fixo_de_teste' },
      fetch: () => Promise.reject(new Error('não devia chamar a rede')),
    });
    expect(tokens.kind).toBe('static');
    expect(await tokens.get()).toBe('shpat_fixo_de_teste');
    expect(tokens.invalidate()).toBe(false);
  });

  it('troca uma vez e guarda em memória: as chamadas seguintes não voltam à Shopify', async () => {
    const r = rig();
    const first = await r.tokens.get();
    expect(await r.tokens.get()).toBe(first);
    await r.reader.shop();
    await r.reader.shop();
    expect(r.server.stats.tokenGrants).toBe(1);
    // O token que chegou à loja foi o da troca (o cabeçalho é posto a cada chamada).
    expect(r.server.requests.every((q) => q.authorized && q.tokenKind === 'read')).toBe(true);
  });

  it('chamadas simultâneas esperam a MESMA troca (uma só requisição)', async () => {
    const r = rig();
    const all = await Promise.all(Array.from({ length: 8 }, () => r.tokens.get()));
    expect(new Set(all).size).toBe(1);
    expect(r.server.stats.tokenGrants).toBe(1);
  });

  it('renova ANTES de vencer: faltando menos de 10 minutos, troca de novo', async () => {
    const r = rig({ ttlSeconds: 3600 });
    const first = await r.tokens.get();
    r.clock.advance(3600_000 - DEFAULT_RENEW_BEFORE_MS - 1_000); // ainda sobra mais de 10 min
    expect(await r.tokens.get()).toBe(first);
    r.clock.advance(2_000); // agora sobra menos
    const second = await r.tokens.get();
    expect(second).not.toBe(first);
    expect(r.server.stats.tokenGrants).toBe(2);
    await r.reader.shop();
    expect(r.server.stats.unauthorized).toBe(0);
  });

  it('a validade curta prova a renovação de ponta a ponta: o leitor segue lendo depois de o primeiro token vencer', async () => {
    const r = rig({ ttlSeconds: 1200 });
    await r.reader.shop();
    r.clock.advance(1200_000 + 1);
    await r.reader.shop();
    expect(r.server.stats.tokenGrants).toBe(2);
    expect(r.server.stats.unauthorized).toBe(0);
  });

  it('`invalidate` força a troca; com o token antigo como argumento, só invalida se ele ainda é o guardado', async () => {
    const r = rig();
    const first = await r.tokens.get();
    expect(r.tokens.invalidate(first)).toBe(true);
    const second = await r.tokens.get();
    expect(second).not.toBe(first);
    r.tokens.invalidate(first); // outro pedido que levou 401 com o token VELHO: não derruba o novo
    expect(await r.tokens.get()).toBe(second);
    expect(r.server.stats.tokenGrants).toBe(2);
  });

  it('uma troca que falha não fica guardada: a próxima chamada tenta de novo', async () => {
    const r = rig();
    r.server.tokenFaults.push({ kind: 'http', status: 503 });
    const error = await failure(r.tokens.get());
    expect(error.code).toBe('shopify.oauth_unavailable');
    expect(await r.tokens.get()).toMatch(/^shpat_fixture_minted_read_/);
  });
});

describe('HTTP 401: invalida e repete UMA vez', () => {
  it('o token foi recusado pela loja antes da hora: troca de novo e a chamada dá certo', async () => {
    const r = rig();
    await r.reader.shop();
    r.server.faults.push({ kind: 'http', status: 401 });
    const shop = await r.reader.shop();
    expect(shop.domain).toBe(FAKE_SHOP_DOMAIN);
    expect(r.server.stats.tokenGrants).toBe(2);
    expect(r.log.entries.some((e) => e.msg?.includes('renovando uma vez'))).toBe(true);
  });

  it('se o token novo também é recusado, para: nada de laço de trocas', async () => {
    const r = rig();
    await r.reader.shop();
    r.server.faults.push({ kind: 'http', status: 401 }, { kind: 'http', status: 401 });
    const error = await failure(r.reader.shop());
    expect(error.code).toBe('shopify.unauthorized');
    expect(r.server.stats.tokenGrants).toBe(2);
  });

  it('com token fixo não há troca: o 401 sobe como sempre', async () => {
    const clock = new VirtualClock();
    const server = new FakeShopifyServer({ now: clock.now });
    const reader = createShopifyReader({
      shopDomain: FAKE_SHOP_DOMAIN,
      accessToken: 'shpat_token_errado_de_teste',
      mode: 'fake',
      fetch: server.fetch,
      now: clock.now,
      sleep: clock.sleep,
    });
    const error = await failure(reader.shop());
    expect(error.code).toBe('shopify.unauthorized');
    expect(server.calls).toBe(1);
    expect(server.stats.tokenGrants).toBe(0);
  });

  it('falha passageira na troca entra na espera do conector e a leitura conclui', async () => {
    const r = rig();
    r.server.tokenFaults.push({ kind: 'network' }, { kind: 'http', status: 502 });
    await r.reader.shop();
    expect(r.clock.slept.length).toBe(2);
    expect(r.server.stats.tokenGrants).toBe(1);
  });
});

describe('cada classe de erro, sem o secret e sem o token (INV-004, INV-008)', () => {
  // Montado em tempo de execução: nada com cara de segredo fixo no arquivo (INV-008).
  const SECRET = ['valor', 'que', 'nunca', 'pode', 'aparecer', '0123456789'].join('-');
  const provider = (fetch: FetchApi, log = captureLogger()) => ({
    log,
    tokens: createShopifyTokenProvider({
      shopDomain: 'homefy.myshopify.com',
      auth: { kind: 'client_credentials', clientId: 'id-de-teste-0123', clientSecret: SECRET },
      fetch,
      logger: log,
    }),
  });
  const answering = (status: number, body: unknown): FetchApi => {
    return () => Promise.resolve(Response.json(body, { status }));
  };

  it('Client ID ou secret errado → oauth_invalid_client', async () => {
    const bad = fixture('invalid-client') as { status: number; body: unknown };
    const { tokens, log } = provider(answering(bad.status, bad.body));
    const error = await failure(tokens.get());
    expect(error.code).toBe('shopify.oauth_invalid_client');
    expect(error.retryable).toBe(false);
    expect(everything(log, error)).not.toContain(SECRET);
    expect(everything(log, error)).not.toContain('texto de exemplo');
  });

  it('a Shopify falsa recusa um par desconhecido do mesmo jeito', async () => {
    const r = rig({
      auth: { kind: 'client_credentials', clientId: FAKE_READ_CLIENT_ID, clientSecret: SECRET },
    });
    const error = await failure(r.reader.shop());
    expect(error.code).toBe('shopify.oauth_invalid_client');
    expect(r.server.stats.tokenRefusals).toBe(1);
    expect(r.server.calls).toBe(0); // nenhuma consulta saiu sem token
    expect(everything(r.log, error)).not.toContain(SECRET);
  });

  it('app e loja em organizações diferentes → oauth_shop_not_permitted', async () => {
    const bad = fixture('shop-not-permitted') as { status: number; body: unknown };
    const { tokens, log } = provider(answering(bad.status, bad.body));
    const error = await failure(tokens.get());
    expect(error.code).toBe('shopify.oauth_shop_not_permitted');
    expect(error.message).toMatch(/mesma organização/);
    expect(everything(log, error)).not.toContain('texto de exemplo');

    const r = rig();
    r.server.shopNotPermitted = true;
    expect((await failure(r.reader.shop())).code).toBe('shopify.oauth_shop_not_permitted');
  });

  it('rede fora ou prazo vencido → oauth_network (vale tentar de novo), sem a causa encadeada', async () => {
    const { tokens, log } = provider(() =>
      Promise.reject(new TypeError(`fetch failed for client_secret=${SECRET}`)),
    );
    const error = await failure(tokens.get());
    expect(error.code).toBe('shopify.oauth_network');
    expect(error.retryable).toBe(true);
    expect(error.cause).toBeUndefined();
    expect(everything(log, error)).not.toContain(SECRET);
  });

  it.each([
    ['sem access_token', { scope: 'read_products', expires_in: 86399 }],
    [
      'expires_in como texto',
      { access_token: 'shpat_x_0123456789', scope: '', expires_in: '86399' },
    ],
    ['expires_in zero', { access_token: 'shpat_x_0123456789', scope: '', expires_in: 0 }],
    ['lista no lugar do objeto', ['shpat_x_0123456789']],
    ['HTML no lugar de JSON', null],
  ])('formato inesperado (%s) → oauth_bad_response', async (_name, body) => {
    const fetch: FetchApi =
      body === null
        ? () => Promise.resolve(new Response('<html>manutenção</html>', { status: 200 }))
        : answering(200, body);
    const { tokens, log } = provider(fetch);
    const error = await failure(tokens.get());
    expect(error.code).toBe('shopify.oauth_bad_response');
    expect(everything(log, error)).not.toContain('shpat_x_0123456789');
  });

  it('outros status: 5xx e 429 valem nova tentativa; 404 é loja; o resto é recusa genérica', async () => {
    const code = async (status: number): Promise<[string, boolean]> => {
      const error = await failure(provider(answering(status, {})).tokens.get());
      return [error.code, error.retryable];
    };
    expect(await code(500)).toEqual(['shopify.oauth_unavailable', true]);
    expect(await code(429)).toEqual(['shopify.oauth_unavailable', true]);
    expect(await code(404)).toEqual(['shopify.oauth_shop_not_found', false]);
    expect(await code(400)).toEqual(['shopify.oauth_refused', false]);
    expect(await code(401)).toEqual(['shopify.oauth_invalid_client', false]);
  });

  it('o log da troca bem-sucedida leva a validade e a contagem de escopos, nunca o token nem o secret', async () => {
    const r = rig();
    const token = await r.tokens.get();
    await r.reader.shop();
    const text = everything(r.log);
    expect(text).toContain('guardado só em memória');
    expect(text).not.toContain(token);
    expect(text).not.toContain(FAKE_READ_CLIENT_SECRET);
    expect(shopifyAuthSecrets(READ_APP)).toEqual([FAKE_READ_CLIENT_SECRET]);
    expect(shopifyAuthSecrets({ kind: 'static', token: 't' })).toEqual(['t']);
  });
});

describe('destino fixo (INV-008): o secret só viaja para a loja configurada', () => {
  const guarded = (base: typeof fetch) =>
    createShopifyTokenProvider({ shopDomain: 'homefy.myshopify.com', auth: READ_APP, base });

  it('usa https, o host da loja, o caminho fixo, sem seguir redirecionamento e com prazo', async () => {
    const calls: { url: string; redirect?: string; hasSignal: boolean }[] = [];
    const base = ((url: string, init: RequestInit = {}) => {
      calls.push({
        url: String(url),
        ...(init.redirect === undefined ? {} : { redirect: init.redirect }),
        hasSignal: init.signal instanceof AbortSignal,
      });
      return Promise.resolve(Response.json(fixture('client-credentials-ok')));
    }) as typeof fetch;
    await guarded(base).get();
    expect(calls).toEqual([
      {
        url: 'https://homefy.myshopify.com/admin/oauth/access_token',
        redirect: 'error',
        hasSignal: true,
      },
    ]);
  });

  it('um redirecionamento vira erro de rede (o corpo com o secret não é reenviado)', async () => {
    const base = (() => Promise.reject(new TypeError('unexpected redirect'))) as typeof fetch;
    expect((await failure(guarded(base).get())).code).toBe('shopify.oauth_network');
  });

  it('só aceita <loja>.myshopify.com e um par completo', () => {
    for (const shopDomain of ['evil.example.com', 'homefy.myshopify.com.evil.com', '']) {
      expect(() => createShopifyTokenProvider({ shopDomain, auth: READ_APP })).toThrow(
        /myshopify\.com/,
      );
    }
    expect(() =>
      createShopifyTokenProvider({
        shopDomain: 'homefy.myshopify.com',
        auth: { kind: 'client_credentials', clientId: '', clientSecret: 'x' },
      }),
    ).toThrow(/vazio/);
  });
});

describe('os dois apps continuam separados com token obtido na troca (Q-06, INV-001)', () => {
  it('o leitor recusa o token de um app de leitura que ganhou escopo de escrita', async () => {
    const r = rig();
    r.server.store.scopes.push('write_themes');
    const error = await failure(r.reader.shop());
    expect(error.code).toBe('shopify.token_can_write');
    expect(error.details).toMatchObject({ scopes: ['write_themes'] });
  });

  it('o leitor recusa o token do app de ESCRITA usado como leitura', async () => {
    const r = rig({ auth: WRITE_APP });
    expect((await failure(r.reader.shop())).code).toBe('shopify.token_can_write');
  });

  it('o escritor aceita o token do app de escrita (só write_products) e recusa o que pode mais', async () => {
    const clock = new VirtualClock();
    const server = new FakeShopifyServer({ now: clock.now });
    const writer = (auth: ShopifyAuth) =>
      createShopifyWriter({
        shopDomain: FAKE_SHOP_DOMAIN,
        tokens: createShopifyTokenProvider({
          shopDomain: FAKE_SHOP_DOMAIN,
          auth,
          fetch: server.fetch,
          now: clock.now,
        }),
        mode: 'fake',
        fetch: server.fetch,
        now: clock.now,
        sleep: clock.sleep,
      });
    expect((await writer(WRITE_APP).shop()).scopes).toContain('write_products');
    // O app de leitura não serve para escrever: falta write_products.
    expect((await failure(writer(READ_APP).shop())).code).toBe('shopify.scope_missing');
    server.store.writeScopes.push('write_themes');
    const error = await failure(writer(WRITE_APP).shop());
    expect(error.code).toBe('shopify.token_too_powerful');
    expect(error.details).toMatchObject({ scopes: ['write_themes'] });
  });

  it('o token vencido deixa de valer na loja falsa (401), como na de verdade', async () => {
    const clock = new VirtualClock();
    const server = new FakeShopifyServer({ now: clock.now, tokenTtlSeconds: 60 });
    const grant = await server.fetch(`https://${FAKE_SHOP_DOMAIN}${TOKEN_PATH}`, {
      method: 'POST',
      body: JSON.stringify({
        grant_type: 'client_credentials',
        client_id: FAKE_READ_CLIENT_ID,
        client_secret: FAKE_READ_CLIENT_SECRET,
      }),
    });
    const { access_token: token } = TokenGrantResponse.parse(await grant.json());
    const ask = () =>
      server.fetch(`https://${FAKE_SHOP_DOMAIN}/admin/api/2026-10/graphql.json`, {
        method: 'POST',
        headers: { 'x-shopify-access-token': token },
        body: JSON.stringify({ query: '{ shop { name } }' }),
      });
    expect((await ask()).status).toBe(200);
    clock.advance(61_000);
    expect((await ask()).status).toBe(401);
  });
});
