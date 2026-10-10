/**
 * INV-008 — Nenhum segredo nos logs. O teste do T-005: `authorization` e `apikey` nunca aparecem no log.
 *
 * Duas camadas de prova: a função de redação, isolada, e o servidor REAL (`buildServer`) com o logger real
 * escrevendo em memória. No servidor, tentamos vazar de todos os jeitos que um programador distraído vazaria:
 * logar os cabeçalhos inteiros, um objeto aninhado, uma URL com credencial no parâmetro e uma exceção que
 * carrega a string de conexão do banco.
 */
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { createScrubber, isSensitiveKey, REDACTED, redactingSink } from '../src/lib/redact';
import { createTestApp, memoryLog, type TestApp } from './http/app';

describe('isSensitiveKey', () => {
  it.each([
    'authorization',
    'Authorization',
    'Proxy-Authorization',
    'apikey',
    'apiKey',
    'API_KEY',
    'x-api-key',
    'X-Api-Key',
    'cookie',
    'Cookie',
    'set-cookie',
    'Set-Cookie',
    'password',
    'accessToken',
    'access_token',
    'refreshToken',
    'client_secret',
    'CLIENT-SECRET',
    'sessionSecret',
    'privateKey',
    'rawBody',
    'webhookBody',
    // O escopo no fim do nome da variável de ambiente não esconde o segredo.
    'SHOPIFY_TOKEN_WRITE',
    'META_MCP_TOKEN_READ',
    'KLING_API_KEY_WRITE',
    'R2_KEY_WRITE',
  ])('%s é sensível', (key) => {
    expect(isSensitiveKey(key)).toBe(true);
  });

  it.each([
    'user-agent',
    'content-type',
    'host',
    'method',
    'url',
    'statusCode',
    'reqId',
    'level',
    'msg',
    'thread',
    'spread',
    'tokens_used_total',
  ])('%s não é sensível', (key) => {
    expect(isSensitiveKey(key)).toBe(false);
  });
});

describe('createScrubber', () => {
  const scrub = createScrubber(['senha-do-banco-123', 'curto']);

  it('redige por nome em qualquer profundidade, inclusive dentro de listas', () => {
    const out = scrub.value({
      ok: 1,
      headers: { Authorization: 'Bearer abc', 'user-agent': 'jarvis' },
      deep: { list: [{ apiKey: 'k1', fine: true }, { nested: { clientSecret: 's1' } }] },
    });
    expect(out).toEqual({
      ok: 1,
      headers: { Authorization: REDACTED, 'user-agent': 'jarvis' },
      deep: { list: [{ apiKey: REDACTED, fine: true }, { nested: { clientSecret: REDACTED } }] },
    });
  });

  it('deixa passar números, booleanos e nulos', () => {
    expect(scrub.value({ a: 1, b: false, c: null })).toEqual({ a: 1, b: false, c: null });
  });

  it('redige o texto: Bearer, parâmetros sensíveis de URL e a senha da string de conexão', () => {
    expect(scrub.text('chamou com Bearer abc.DEF-123 e falhou')).toBe(
      `chamou com Bearer ${REDACTED} e falhou`,
    );
    expect(scrub.text('GET https://x.test/p?page=2&access_token=zzz&sort=asc')).toBe(
      `GET https://x.test/p?page=2&access_token=${REDACTED}&sort=asc`,
    );
    expect(scrub.text('connect postgres://api_rw:outra-senha@db:5432/homefy falhou')).toBe(
      `connect postgres://api_rw:${REDACTED}@db:5432/homefy falhou`,
    );
  });

  it('remove segredos conhecidos de qualquer texto, e ignora os curtos demais para valer a pena', () => {
    expect(scrub.text('a senha é senha-do-banco-123 mesmo')).toBe(`a senha é ${REDACTED} mesmo`);
    expect(scrub.text('curto continua curto')).toBe('curto continua curto');
  });

  it('linha que não é JSON não é descartada: passa pelo filtro de texto', () => {
    const out: string[] = [];
    redactingSink({ write: (c) => out.push(c) }, scrub).write('aviso: Bearer abc123 vazou');
    expect(out).toEqual([`aviso: Bearer ${REDACTED} vazou`]);
  });

  it('profundidade absurda não derruba o logger', () => {
    let deep: Record<string, unknown> = { fim: 'x' };
    for (let i = 0; i < 100; i += 1) deep = { n: deep };
    expect(() => scrub.value(deep)).not.toThrow();
  });
});

describe('servidor real', () => {
  let t: TestApp;
  const SEGREDOS = [
    'SEGREDO-AUTH',
    'SEGREDO-APIKEY',
    'SEGREDO-XAPIKEY',
    'SEGREDO-COOKIE',
    'SEGREDO-ANINHADO',
    'SEGREDO-TOKEN-URL',
    'SEGREDO-QUERY',
    'SEGREDO-BEARER-ERRO',
  ];

  beforeAll(async () => {
    t = await createTestApp({
      extra: {
        configure: (app) => {
          app.get('/t/headers', (request) => {
            request.log.info({ headers: request.headers }, 'cabeçalhos recebidos');
            return { ok: true };
          });
          app.get('/t/nested', (request) => {
            request.log.info(
              {
                shopify: { accessToken: 'SEGREDO-ANINHADO', shop: 'loja.myshopify.com' },
                deep: [{ client_secret: 'SEGREDO-ANINHADO' }],
                connectors: { META_MCP_TOKEN_WRITE: 'SEGREDO-ANINHADO' },
              },
              'configuração dos conectores',
            );
            return { ok: true };
          });
          app.get('/t/boom', () => {
            throw new Error(
              'falha em https://api.example.com/v1?access_token=SEGREDO-TOKEN-URL&page=2 com Bearer SEGREDO-BEARER-ERRO',
            );
          });
          app.get('/t/db', () => {
            throw new Error(`connection refused: ${t.config.databaseUrl}`);
          });
        },
      },
    });
  });
  afterAll(async () => {
    await t.close();
  });

  it('cabeçalhos autorização, apikey, x-api-key e cookie nunca chegam ao log, mesmo logados de propósito', async () => {
    const res = await t.app.inject({
      method: 'GET',
      url: '/t/headers',
      headers: {
        authorization: 'Bearer SEGREDO-AUTH',
        apikey: 'SEGREDO-APIKEY',
        'x-api-key': 'SEGREDO-XAPIKEY',
        cookie: 'hfy_session=SEGREDO-COOKIE; tema=escuro',
        'user-agent': 'teste-de-redacao/1.0',
      },
    });
    expect(res.statusCode).toBe(200);

    const logged = t.log.entries().find((e) => e.msg === 'cabeçalhos recebidos');
    expect(logged).toBeDefined();
    expect(logged?.headers).toMatchObject({
      authorization: REDACTED,
      apikey: REDACTED,
      'x-api-key': REDACTED,
      cookie: REDACTED,
      'user-agent': 'teste-de-redacao/1.0', // o que não é segredo continua legível
    });
    for (const segredo of SEGREDOS) expect(t.log.text()).not.toContain(segredo);
  });

  it('objetos aninhados com token, secret e key (inclusive nomes de variável de ambiente)', async () => {
    await t.app.inject({ method: 'GET', url: '/t/nested' });

    const logged = t.log.entries().find((e) => e.msg === 'configuração dos conectores');
    expect(logged).toMatchObject({
      shopify: { accessToken: REDACTED, shop: 'loja.myshopify.com' },
      deep: [{ client_secret: REDACTED }],
      connectors: { META_MCP_TOKEN_WRITE: REDACTED },
    });
    expect(t.log.text()).not.toContain('SEGREDO-ANINHADO');
  });

  it('exceção com credencial na mensagem: sai no log redigida e nunca na resposta', async () => {
    const res = await t.app.inject({ method: 'GET', url: '/t/boom?api_key=SEGREDO-QUERY' });

    expect(res.statusCode).toBe(500);
    expect(res.body).not.toContain('SEGREDO');
    expect(t.log.text()).not.toContain('SEGREDO-TOKEN-URL');
    expect(t.log.text()).not.toContain('SEGREDO-BEARER-ERRO');
    expect(t.log.text()).not.toContain('SEGREDO-QUERY');
    expect(t.log.text()).toContain(REDACTED);
  });

  it('a senha do banco numa exceção nunca é registrada nem devolvida', async () => {
    const password = new URL(t.config.databaseUrl).password;
    expect(password).not.toBe('');

    const res = await t.app.inject({ method: 'GET', url: '/t/db' });

    expect(res.statusCode).toBe(500);
    expect(res.body).not.toContain(password);
    expect(t.log.text()).not.toContain(password);
  });

  it('as linhas automáticas de requisição trazem método, URL e status, mas nunca cabeçalhos', async () => {
    const before = t.log.lines.length;
    await t.app.inject({
      method: 'GET',
      url: '/healthz',
      headers: { authorization: 'Bearer SEGREDO-AUTH', cookie: 'hfy_session=SEGREDO-COOKIE' },
    });

    const novas = t.log
      .entries()
      .slice(before)
      .filter((e) => 'req' in e || 'res' in e);
    expect(novas.length).toBeGreaterThanOrEqual(2); // "incoming request" e "request completed"
    for (const linha of novas) {
      expect(linha).not.toHaveProperty('req.headers');
      expect(linha).not.toHaveProperty('res.headers');
    }
    expect(novas.some((l) => (l.req as { method?: string } | undefined)?.method === 'GET')).toBe(
      true,
    );
    for (const segredo of SEGREDOS) expect(t.log.text()).not.toContain(segredo);
  });

  it('cada linha é JSON válido e carrega o id da requisição (reqId)', async () => {
    const m = memoryLog();
    m.write('{"a":1}\n');
    expect(m.entries()).toEqual([{ a: 1 }]);
    await t.app.inject({ method: 'GET', url: '/healthz' });
    expect(t.log.entries().some((e) => typeof e.reqId === 'string')).toBe(true);
  });
});
