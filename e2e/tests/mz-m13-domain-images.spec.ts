/**
 * M13 (ADR-056; ROADMAP T-1309), na pilha de IMAGENS: a API construída como a de produção sobe com a segunda origem (o domínio do Jarvis) e SEM a
 * credencial do Google. Sem Caddy e sem Google falso (o fluxo completo é o `mz-m13-domain.spec.ts`, na pilha nativa), isto prova na imagem:
 *   - o que chega à API com o Host do domínio é recusado (503), em qualquer rota, mesmo sem a borda: a defesa em profundidade da própria API;
 *   - a Tailscale (o outro Host) não passa pelo portão: a API responde pela sessão;
 *   - a integração "Login Google" aparece DESLIGADA na Saúde com o que falta em Conexões, e a API segue saudável (nenhum laço de reinício, ADR-053);
 *   - o pedido de entrada nem começa sem credencial.
 *
 * Regras do registro: INV-011 (sem credencial, ninguém entra), ADR-053 (boot degradado).
 */
import {
  expect,
  request as playwrightRequest,
  test,
  type APIRequestContext,
} from '@playwright/test';
import { ALFRED_URL, COMPOSE, GATE_SITE_PORT, JARVIS_ORIGIN } from '../stack/env';

test.skip(!COMPOSE, 'o fluxo completo é o mz-m13-domain.spec.ts (pilha nativa); aqui só a imagem');

let api: APIRequestContext;
const DOMAIN_HOST = `jarvis.localhost:${GATE_SITE_PORT}`;

test.beforeAll(async () => {
  api = await playwrightRequest.newContext({ baseURL: ALFRED_URL });
});
test.afterAll(async () => {
  await api.dispose();
});

test('a imagem recusa (503) tudo o que chega com o Host do domínio, sem credencial do Google', async () => {
  for (const path of [
    '/api/overview',
    '/api/stream',
    '/auth/session',
    '/auth/login/options',
    '/healthz',
  ]) {
    const res = await api.get(path, { headers: { host: DOMAIN_HOST, accept: 'application/json' } });
    expect(res.status(), path).toBe(503);
    expect((await res.json()).code, path).toBe('access.gate_unavailable');
  }
  const page = await api.get('/auth/google/entrar', { headers: { host: DOMAIN_HOST } });
  expect(page.status()).toBe(503);
  expect(await page.text()).toContain('Configure o login Google em Conexões, pela Tailscale');
  // O começo do login não existe sem credencial.
  const start = await api.get('/auth/google/start', {
    headers: { host: DOMAIN_HOST },
    maxRedirects: 0,
  });
  expect(start.status()).toBe(503);
});

test('a Tailscale (o outro Host) NÃO passa pelo portão: a API responde pela sessão', async () => {
  const tail = new URL(JARVIS_ORIGIN).host;
  const res = await api.get('/api/overview', { headers: { host: tail } });
  expect(res.status()).toBe(401);
  expect((await res.json()).code).toBe('auth.session_required');
});

test('o /readyz segue saudável e mostra o login Google desligado, com o que falta em Conexões', async () => {
  const res = await api.get('/readyz');
  expect(res.status()).toBe(200);
  const body = (await res.json()) as {
    integrations?: Record<string, Record<string, string>> | null;
  };
  expect(body.integrations?.['alfred-api']?.access_gate).toBe(
    'não conectado (falta google_login.client_id, google_login.client_secret)',
  );
});
