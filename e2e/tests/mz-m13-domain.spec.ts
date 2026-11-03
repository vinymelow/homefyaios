/**
 * M13 (ADR-056; ROADMAP T-1309): o Jarvis no domínio, atrás de login Google de UMA conta. Chromium de verdade com passkey virtual, o Jarvis em
 * build de produção, a Alfred e o Postgres, o Caddy de borda com as MESMAS rotas de produção (`jarvis_gate_site`) e um Google FALSO que assina o
 * `id_token` com uma chave de teste (o Google real não é alcançado daqui: ver a ADR-056, "Não está provado até a VPS").
 *
 * O arquivo prova, na ordem:
 *   - a Tailscale (a origem primária, `localhost`) NÃO passa pelo portão: a API responde pela sessão, não pelo Google;
 *   - sem credencial do Google o domínio responde 503 com a frase da Tailscale, e nada chega ao Jarvis nem à API;
 *   - com a credencial mas sem e-mail permitido, também 503: ninguém entra (INV-011);
 *   - o dono cadastra o e-mail em Ajustes (passkey recente); sem o cookie do portão NADA chega ao Jarvis nem à API (302, 401);
 *   - e-mail errado é negado (e fica no Ledger mascarado); o e-mail certo passa e AINDA pede a passkey (duas camadas);
 *   - a passkey é por origem: o convite "Onde usar: Domínio" cria a do domínio (RP ID `jarvis.localhost`), diferente da `localhost`;
 *   - sair no domínio encerra o Google e a passkey; tirar o e-mail da lista fecha o domínio na hora;
 *   - a tela de entrada é acessível e o console do Jarvis ficou limpo.
 *
 * O nome começa por `mz-` para rodar DEPOIS dos outros na mesma pilha. Só na pilha nativa (o Caddy e a segunda API de teste sobem como
 * processos e contêiner avulsos; a de imagens não tem como acrescentá-los ao Compose).
 *
 * Regras do registro: INV-004 (o que vem do Google é validado), INV-008 (nenhum segredo no Ledger), INV-009 (cada entrada e recusa no Ledger),
 * INV-011 (sem credencial ou sem e-mail, ninguém entra).
 */
import {
  expect,
  request as playwrightRequest,
  test,
  type APIRequestContext,
  type BrowserContext,
  type Page,
} from '@playwright/test';
import { bootstrapCode } from '../stack/cli';
import { withAdminDb } from '../stack/db';
import { startEdge, waitForEdge, type RunningEdge } from '../stack/edge';
import {
  ALFRED_PORT,
  apiEnv,
  COMPOSE,
  FAKE_GOOGLE_URL,
  GATE_OFF_ALFRED_PORT,
  GATE_OFF_SITE_PORT,
  GATE_SITE_PORT,
  JARVIS_OFF_ORIGIN,
  JARVIS_ORIGIN,
  JARVIS_PORT,
  JARVIS_PUBLIC_ORIGIN,
  ROLE_DB_URL,
} from '../stack/env';
import { start, stop, waitForUrl, type Proc } from '../stack/processes';
import { expectAccessible, registerNewDevice } from './support';

test.describe.configure({ mode: 'serial' });
test.skip(COMPOSE, 'o Caddy e a segunda API de teste sobem como processos: só na pilha nativa');

const OWNER = 'dono.teste@example.com';
const INTRUDER = 'intruso@example.com';
const GATE_COOKIE = '__Host-hfy_gate';

let context: BrowserContext;
let page: Page;
let anonymous: APIRequestContext;
let offApi: Proc;
const edges: RunningEdge[] = [];
const problems: string[] = [];

/**
 * Uma requisição SEM navegador (sem cookie) ao domínio de teste. `*.localhost` só resolve dentro do Chromium: aqui a conexão vai ao 127.0.0.1 e o
 * `Host` diz a qual site do Caddy ela se destina (o Caddy escolhe o site pelo Host, como em produção).
 */
async function viaEdge(
  origin: string,
  path: string,
  options: {
    method?: 'GET' | 'POST';
    headers?: Record<string, string>;
    data?: unknown;
    redirects?: boolean;
  } = {},
) {
  const { host, port } = new URL(origin);
  const target = `http://127.0.0.1:${port}${path}`;
  const common = {
    headers: { host, ...options.headers },
    maxRedirects: options.redirects ? 20 : 0,
  };
  return options.method === 'POST'
    ? anonymous.post(target, { ...common, data: options.data })
    : anonymous.get(target, common);
}

/** O "usuário" do Google falso: quem entra na próxima vez. */
async function googleSignsInAs(email: string | null): Promise<void> {
  const res = await fetch(`${FAKE_GOOGLE_URL}/__fake/identity`, {
    method: 'POST',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify({ email }),
  });
  expect(res.status).toBe(200);
}

const ledger = (type: string) =>
  withAdminDb(
    async (db) =>
      (
        await db.query<{ actor: string; payload: Record<string, unknown> }>(
          'SELECT actor, payload FROM events WHERE type = $1 ORDER BY seq',
          [type],
        )
      ).rows,
  );

const gateCookie = async () =>
  (await context.cookies(JARVIS_PUBLIC_ORIGIN)).find((c) => c.name === GATE_COOKIE);

/** Entra pelo Google no domínio: abre a tela de entrada e segue o botão. */
async function signInWithGoogle(): Promise<void> {
  await page.goto(`${JARVIS_PUBLIC_ORIGIN}/auth/google/entrar`);
  await page.getByRole('link', { name: 'Entrar com Google' }).click();
}

test.beforeAll(async ({ browser }) => {
  test.setTimeout(180_000);
  // O domínio com credencial: o Caddy leva a API e o Jarvis da pilha. O Jarvis não muda: a porta do e2e (a Tailscale) e o domínio são a MESMA app.
  edges.push(
    startEdge(
      'gate',
      { address: `jarvis.localhost:${GATE_SITE_PORT}`, snippet: 'jarvis_gate_site' },
      { alfred: `127.0.0.1:${ALFRED_PORT}`, jarvis: `127.0.0.1:${JARVIS_PORT}` },
    ),
  );
  // O mesmo domínio SEM a credencial do Google: outra API (mesmo banco e papéis, outra porta), outro Caddy. Nada chega ao Jarvis.
  offApi = start(
    'alfred-api-off',
    process.execPath,
    ['--import', 'tsx', 'apps/alfred/src/main.api.ts'],
    {
      ...apiEnv(ROLE_DB_URL('api_rw')),
      PORT: String(GATE_OFF_ALFRED_PORT),
      ALFRED_PUBLIC_URL: `http://127.0.0.1:${GATE_OFF_ALFRED_PORT}`,
      JARVIS_PUBLIC_ORIGIN: JARVIS_OFF_ORIGIN,
      GOOGLE_LOGIN_CLIENT_ID: '',
      GOOGLE_LOGIN_CLIENT_SECRET: '',
    },
  );
  await waitForUrl('alfred-api-off', `http://127.0.0.1:${GATE_OFF_ALFRED_PORT}/readyz`, offApi);
  edges.push(
    startEdge(
      'gate-off',
      { address: `jarvis-off.localhost:${GATE_OFF_SITE_PORT}`, snippet: 'jarvis_gate_site' },
      { alfred: `127.0.0.1:${GATE_OFF_ALFRED_PORT}`, jarvis: `127.0.0.1:${JARVIS_PORT}` },
    ),
  );
  await waitForEdge(JARVIS_PUBLIC_ORIGIN);
  await waitForEdge(JARVIS_OFF_ORIGIN);

  anonymous = await playwrightRequest.newContext();
  context = await browser.newContext({ reducedMotion: 'reduce' });
  page = await context.newPage();
  page.on('pageerror', (e) => problems.push(`pageerror: ${e.message}`));
  page.on('console', (m) => {
    if (m.type() === 'error' && !/Failed to load resource/.test(m.text())) {
      problems.push(`console: ${m.text()}`);
    }
  });
});

test.afterAll(async () => {
  await anonymous?.dispose();
  await context?.close();
  for (const edge of edges) edge.stop();
  if (offApi) await stop(offApi);
});

test('a Tailscale (origem primária) NÃO passa pelo portão: entra só com a passkey', async () => {
  // Sem cookie do portão e sem sessão, a API responde pela SESSÃO (401 de passkey), nunca pelo Google.
  const res = await anonymous.get(
    `${JARVIS_ORIGIN.replace('localhost', '127.0.0.1')}/api/overview`,
  );
  expect(res.status()).toBe(401);
  expect((await res.json()).code).toBe('auth.session_required');
  // O primeiro acesso de sempre, pelo código de bootstrap: a passkey nasce com o RP ID `localhost`.
  await registerNewDevice(context, page, bootstrapCode);
  const rows = await withAdminDb(
    async (db) =>
      (await db.query<{ rp_id: string | null }>('SELECT rp_id FROM passkeys ORDER BY created_at'))
        .rows,
  );
  expect(rows.length).toBeGreaterThanOrEqual(1);
  expect(rows.every((r) => r.rp_id === 'localhost')).toBe(true);
});

test('sem credencial do Google o domínio responde 503 e nada chega ao Jarvis nem à API', async () => {
  const nav = await page.goto(`${JARVIS_OFF_ORIGIN}/`);
  expect(nav?.status()).toBe(503);
  await expect(page.locator('body')).toContainText(
    'Configure o login Google em Conexões, pela Tailscale',
  );
  for (const path of [
    '/',
    '/login',
    '/api/overview',
    '/api/stream',
    '/auth/session',
    '/_next/static/a.js',
  ]) {
    const res = await viaEdge(JARVIS_OFF_ORIGIN, path, { headers: { accept: 'text/html' } });
    expect(res.status(), path).toBe(503);
    expect(await res.text(), path).not.toContain('__next');
  }
  // E o botão de entrar também: não há como começar um login sem credencial.
  expect((await viaEdge(JARVIS_OFF_ORIGIN, '/auth/google/start')).status()).toBe(503);
});

test('com a credencial mas sem e-mail permitido: 503 pedindo o e-mail em Ajustes (ninguém entra)', async () => {
  const nav = await page.goto(`${JARVIS_PUBLIC_ORIGIN}/`);
  expect(nav?.status()).toBe(503);
  await expect(page.locator('body')).toContainText(
    'Defina o e-mail permitido em Ajustes, pela Tailscale',
  );
  const api = await viaEdge(JARVIS_PUBLIC_ORIGIN, '/api/overview');
  expect(api.status()).toBe(503);
  // Mesmo um login "certo" no Google falso não abre nada: o fluxo nem começa.
  await googleSignsInAs(OWNER);
  expect((await viaEdge(JARVIS_PUBLIC_ORIGIN, '/auth/google/start')).status()).toBe(503);
});

test('o dono cadastra o e-mail em Ajustes (passkey recente) e o portão abre', async () => {
  await page.goto('/settings');
  const panel = page.getByTestId('access-panel');
  await expect(panel).toBeVisible();
  await expect(page.getByTestId('access-state')).toContainText('falta o e-mail permitido');
  await expect(page.getByTestId('access-redirect-uri')).toHaveText(
    `${JARVIS_PUBLIC_ORIGIN}/auth/google/callback`,
  );
  await page.getByTestId('access-input').fill(OWNER.toUpperCase());
  await page.getByTestId('access-add').click();
  await page.getByTestId('access-save').click(); // passkey recente (o autenticador virtual a dá)
  await expect(page.getByTestId('access-saved')).toContainText('Lista salva');
  await expect(page.getByTestId('access-state')).toContainText('pronto');
  const rows = await withAdminDb(
    async (db) =>
      (
        await db.query<{ email: string }>(
          'SELECT email FROM access_allowed_emails WHERE removed_at IS NULL',
        )
      ).rows,
  );
  expect(rows).toEqual([{ email: OWNER }]);
  const changed = await ledger('access.allowlist_changed');
  expect(changed.at(-1)?.payload).toMatchObject({
    count: 1,
    added: 1,
    emailsMasked: ['d***@example.com'],
  });
  expect(JSON.stringify(changed)).not.toContain(OWNER);
});

test('sem o cookie do portão NADA chega ao Jarvis nem à API (302 para a entrada, 401 fora de navegação)', async () => {
  for (const path of ['/', '/login', '/settings', '/convite', '/_next/static/chunks/a.js']) {
    const res = await viaEdge(JARVIS_PUBLIC_ORIGIN, path, {
      headers: { accept: 'text/html,application/xhtml+xml' },
    });
    expect(res.status(), path).toBe(302);
    expect(res.headers().location, path).toBe('/auth/google/entrar');
  }
  for (const path of ['/api/overview', '/api/stream', '/auth/session', '/auth/passkeys']) {
    const res = await viaEdge(JARVIS_PUBLIC_ORIGIN, path);
    expect(res.status(), path).toBe(401);
    expect((await res.json()).code, path).toBe('access.gate_required');
  }
  // POST também: a Alfred nem chega a ver o corpo.
  const post = await viaEdge(JARVIS_PUBLIC_ORIGIN, '/auth/login/options', {
    method: 'POST',
    headers: { origin: JARVIS_PUBLIC_ORIGIN, 'x-jarvis': '1', 'content-type': 'application/json' },
    data: {},
  });
  expect(post.status()).toBe(401);
  // A tela de entrada é a da Alfred (HTML mínimo, CSP fechada), não a do Jarvis.
  await page.goto(`${JARVIS_PUBLIC_ORIGIN}/`);
  await expect(page).toHaveURL(`${JARVIS_PUBLIC_ORIGIN}/auth/google/entrar`);
  await expect(page.getByRole('heading', { name: 'Jarvis' })).toBeVisible();
  await expect(page.getByRole('link', { name: 'Entrar com Google' })).toBeVisible();
  const entrar = await viaEdge(JARVIS_PUBLIC_ORIGIN, '/auth/google/entrar');
  expect(entrar.headers()['content-security-policy']).toContain("default-src 'none'");
  expect(await entrar.text()).not.toMatch(/<script/i);
  await expectAccessible(page, 'Entrar com Google');
});

test('o e-mail errado é negado: nenhum cookie, e a recusa fica no Ledger mascarada', async () => {
  await googleSignsInAs(INTRUDER);
  await signInWithGoogle();
  await expect(page.getByRole('heading', { name: 'Este e-mail não pode entrar' })).toBeVisible();
  expect(await gateCookie()).toBeUndefined();
  const denied = await ledger('access.gate.denied');
  expect(denied.at(-1)).toMatchObject({
    actor: 'system',
    payload: { reason: 'email_not_allowed', emailMasked: 'i***@example.com' },
  });
  expect(JSON.stringify(denied)).not.toContain(INTRUDER);
  // E continua sem entrar.
  const res = await viaEdge(JARVIS_PUBLIC_ORIGIN, '/api/overview');
  expect(res.status()).toBe(401);
  expect((await res.json()).code).toBe('access.gate_required');
});

test('o e-mail certo passa pelo Google e AINDA pede a passkey (duas camadas), que ainda não existe neste endereço', async () => {
  await googleSignsInAs(OWNER);
  await signInWithGoogle();
  await expect(page).toHaveURL(`${JARVIS_PUBLIC_ORIGIN}/login`);
  const cookie = await gateCookie();
  expect(cookie).toMatchObject({ httpOnly: true, secure: true, sameSite: 'Lax', path: '/' });
  // A passkey é por origem: a da Tailscale não vale aqui, e a tela manda pedir o convite.
  await expect(page.getByTestId('passkeys-elsewhere')).toContainText(
    'Neste endereço ainda não há passkey',
  );
  const allowed = await ledger('access.gate.allowed');
  expect(allowed.at(-1)).toMatchObject({
    actor: 'operator',
    payload: { emailMasked: 'd***@example.com', sessionMinutes: 480 },
  });
  expect(JSON.stringify(allowed)).not.toContain(OWNER);
  // Passou do portão, mas a API ainda responde pela SESSÃO: o Google sozinho não entra.
  const api = await page.evaluate(async () => {
    const res = await fetch('/api/overview');
    return { status: res.status, code: ((await res.json()) as { code: string }).code };
  });
  expect(api).toEqual({ status: 401, code: 'auth.session_required' });
});

test('a passkey é por origem: o convite "Onde usar: Domínio" cria a do domínio, com o RP ID do domínio', async () => {
  // Na Tailscale (a origem que o dono já tem): Configurações → Convidar outro aparelho → Onde usar: Domínio.
  await page.goto('/settings');
  await page.getByTestId('invite-origin').selectOption(JARVIS_PUBLIC_ORIGIN);
  await page.getByTestId('invite-device').click(); // passkey recente
  const link = (await page.getByTestId('invite-link').locator('code').innerText()).trim();
  expect(link.startsWith(`${JARVIS_PUBLIC_ORIGIN}/convite#`)).toBe(true);
  // O link abre no domínio (passando pelo portão, que já está aberto neste navegador) e cria a passkey.
  await page.goto(link);
  await page.getByTestId('invite-register').click();
  await expect(page.getByTestId('invite-done')).toBeVisible();
  await page.goto(`${JARVIS_PUBLIC_ORIGIN}/`);
  await expect(page.getByTestId('status-strip')).toBeVisible();
  const rows = await withAdminDb(
    async (db) =>
      (await db.query<{ rp_id: string }>('SELECT rp_id FROM passkeys ORDER BY created_at')).rows,
  );
  expect(new Set(rows.map((r) => r.rp_id))).toEqual(new Set(['localhost', 'jarvis.localhost']));
  // A tela de Ajustes diz onde cada passkey vale e quantas há em cada endereço.
  await page.goto(`${JARVIS_PUBLIC_ORIGIN}/settings`);
  await expect(page.getByTestId('passkey-list')).toContainText('vale em jarvis.localhost');
  await expect(page.getByTestId('access-origins')).toContainText('1 passkey');
});

test('sair no domínio encerra as duas camadas; entrar de novo pede o Google e depois a passkey', async () => {
  await page.goto(`${JARVIS_PUBLIC_ORIGIN}/settings`);
  await page.getByTestId('logout').click();
  // A sessão da passkey e o cookie do Google saíram juntos: a rota seguinte já é a do portão.
  await expect(page).toHaveURL(`${JARVIS_PUBLIC_ORIGIN}/auth/google/entrar`);
  expect(await gateCookie()).toBeUndefined();
  await googleSignsInAs(OWNER);
  await page.getByRole('link', { name: 'Entrar com Google' }).click();
  await expect(page).toHaveURL(`${JARVIS_PUBLIC_ORIGIN}/login`);
  await page.getByTestId('login-passkey').click(); // a passkey do DOMÍNIO
  await expect(page.getByTestId('status-strip')).toBeVisible();
});

test('tirar o e-mail da lista fecha o domínio na hora (503) e a Tailscale segue de pé', async () => {
  await page.goto('/settings'); // a Tailscale, com a sessão dela
  await expect(page.getByTestId('access-panel')).toBeVisible();
  await page.getByTestId(`access-remove-${OWNER}`).click();
  await page.getByTestId('access-save').click(); // passkey recente
  await expect(page.getByTestId('access-saved')).toBeVisible();
  await expect(page.getByTestId('access-state')).toContainText('falta o e-mail permitido');
  const closed = await viaEdge(JARVIS_PUBLIC_ORIGIN, '/api/overview');
  expect(closed.status()).toBe(503);
  const nav = await page.goto(`${JARVIS_PUBLIC_ORIGIN}/`);
  expect(nav?.status()).toBe(503);
  // A reserva continua: a Tailscale abre com a passkey dela.
  await page.goto('/');
  await expect(page.getByTestId('status-strip')).toBeVisible();
  // Nenhuma credencial do Google no Ledger (INV-008).
  const everything = await withAdminDb(async (db) =>
    JSON.stringify((await db.query('SELECT payload FROM events')).rows),
  );
  expect(everything).not.toContain('e2e-fake-google-client-secret-not-real');
});

test('nenhum erro de JavaScript apareceu no console do Jarvis durante todo o fluxo', () => {
  expect(problems).toEqual([]);
});
