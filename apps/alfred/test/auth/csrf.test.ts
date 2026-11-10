/**
 * INV-016 — CSRF. Além de `SameSite=Strict`, toda rota que muda estado em `/api/*` e `/auth/*` confere que o
 * `Origin` é EXATAMENTE a origem do Jarvis e exige `X-Jarvis: 1`. Os webhooks ficam de fora (têm HMAC próprio).
 */
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { createTestApp, TEST_ORIGIN, type TestApp } from '../http/app';

let t: TestApp;

beforeAll(async () => {
  t = await createTestApp({
    extra: {
      configure: (app) => {
        for (const method of ['post', 'put', 'patch', 'delete'] as const) {
          app[method]('/api/t/mutate', () => ({ ok: true }));
        }
        app.get('/api/t/read', () => ({ ok: true }));
        app.post('/webhooks/t', () => ({ ok: true }));
        app.post('/voice/tools/t', () => ({ ok: true }));
      },
    },
  });
});
afterAll(async () => {
  await t.close();
});

const call = (
  method: 'POST' | 'PUT' | 'PATCH' | 'DELETE' | 'GET',
  url: string,
  headers: Record<string, string>,
) => t.app.inject({ method, url, headers, ...(method === 'GET' ? {} : { payload: '{}' }) });

const BODY = { 'content-type': 'application/json' };
const VALID = { ...BODY, origin: TEST_ORIGIN, 'x-jarvis': '1' };

describe.each(['POST', 'PUT', 'PATCH', 'DELETE'] as const)('%s em /api/*', (method) => {
  it('sem Origin: 403', async () => {
    const res = await call(method, '/api/t/mutate', { ...BODY, 'x-jarvis': '1' });
    expect(res.statusCode).toBe(403);
    expect(res.json()).toMatchObject({ code: 'auth.csrf_origin' });
  });

  it.each([
    'https://evil.example',
    'null', // formulário em iframe sandbox, ou origem opaca
    `${TEST_ORIGIN}.evil.example`, // prefixo da origem certa
    `${TEST_ORIGIN}/`, // com barra: não é uma origem
    'HTTP://LOCALHOST:3000', // o navegador sempre envia minúsculas
    'http://localhost:3001', // porta diferente
    'https://localhost:3000', // esquema diferente
  ])('Origin %s: 403', async (origin) => {
    const res = await call(method, '/api/t/mutate', { ...BODY, origin, 'x-jarvis': '1' });
    expect(res.statusCode).toBe(403);
    expect(res.json()).toMatchObject({ code: 'auth.csrf_origin' });
  });

  it.each([undefined, '0', 'true', '1 ', 'yes'])(
    'Origin certa e X-Jarvis=%s: 403',
    async (value) => {
      const headers: Record<string, string> = { ...BODY, origin: TEST_ORIGIN };
      if (value !== undefined) headers['x-jarvis'] = value;
      const res = await call(method, '/api/t/mutate', headers);
      expect(res.statusCode).toBe(403);
      expect(res.json()).toMatchObject({ code: 'auth.csrf_header' });
    },
  );

  it('Origin e X-Jarvis corretos: passa do CSRF', async () => {
    expect((await call(method, '/api/t/mutate', VALID)).statusCode).toBe(200);
  });
});

describe('o que a proteção cobre e o que deixa de fora', () => {
  it('leituras (GET) não são afetadas', async () => {
    expect((await call('GET', '/api/t/read', {})).statusCode).toBe(200);
  });

  it('POST de formulário de outro site (text/plain, sem pré-verificação) é barrado pelo CSRF antes de qualquer outra coisa', async () => {
    const res = await t.app.inject({
      method: 'POST',
      url: '/api/t/mutate',
      headers: { origin: 'https://evil.example', 'content-type': 'text/plain' },
      payload: 'a=1',
    });
    expect(res.statusCode).toBe(403);
  });

  it('o CSRF vem antes da autenticação: requisição de fora nem descobre se há sessão', async () => {
    const res = await call('POST', '/auth/logout', {
      ...BODY,
      origin: 'https://evil.example',
      'x-jarvis': '1',
    });
    expect(res.statusCode).toBe(403); // e não 401
  });

  it.each(['/auth/login/options', '/auth/login/verify', '/auth/register/options', '/auth/logout'])(
    'as rotas de autenticação (%s) também conferem',
    async (url) => {
      const res = await call('POST', url, {
        ...BODY,
        origin: 'https://evil.example',
        'x-jarvis': '1',
      });
      expect(res.statusCode).toBe(403);
      expect(res.json()).toMatchObject({ code: 'auth.csrf_origin' });
    },
  );

  it('webhooks e ferramentas de voz ficam de fora: têm HMAC e token próprios, e não aceitam cookie', async () => {
    expect((await call('POST', '/webhooks/t', BODY)).statusCode).toBe(200);
    expect((await call('POST', '/voice/tools/t', BODY)).statusCode).toBe(200);
  });

  it('a barra de consulta não engana o prefixo protegido', async () => {
    const res = await call('POST', '/api/t/mutate?x=/webhooks/', { ...BODY });
    expect(res.statusCode).toBe(403);
  });

  it('OPTIONS (pré-verificação de outro site) não ganha CORS: sem rota, sem cabeçalhos de permissão', async () => {
    const res = await t.app.inject({
      method: 'OPTIONS',
      url: '/api/t/mutate',
      headers: { origin: 'https://evil.example', 'access-control-request-method': 'POST' },
    });
    expect(res.headers['access-control-allow-origin']).toBeUndefined();
  });
});

describe('o caminho codificado não fura a conferência (G-199)', () => {
  // O roteador decodifica o caminho antes de casar a rota: `/%61pi/...` É `/api/...`.
  it.each(['/%61pi/t/mutate', '/%61%70%69/t/mutate', '/api/t/%6dutate'])(
    'POST %s sem Origin: 403, como em /api',
    async (url) => {
      const res = await call('POST', url, { ...BODY, 'x-jarvis': '1' });
      expect(res.statusCode).toBe(403);
    },
  );

  it('com Origin e X-Jarvis certos o caminho codificado segue valendo', async () => {
    const res = await call('POST', '/%61pi/t/mutate', VALID);
    expect(res.statusCode).toBe(200);
  });
});
