/**
 * Marco M0 de ponta a ponta (IMPLEMENTATION.md §15.1, ROADMAP T-008/T-010). Chromium de verdade, autenticador de
 * passkey virtual (CDP), Jarvis em build de produção, Alfred (API + agendador) e Postgres 17 reais; conectores falsos.
 *
 * O fluxo é UM só, encadeado: o primeiro teste registra a passkey e os seguintes dependem dela. Cada teste diz o que
 * prova; os que protegem dinheiro ou acesso (kill switch, sessão) provam também o caminho que NÃO deve funcionar.
 *
 * Regras do registro que este arquivo impõe de ponta a ponta:
 *   INV-008  nada de endereço interno nem segredo no que o navegador recebe;
 *   INV-011  o padrão seguro é parar (descer só do nível que o dono viu; dados atrasados não liberam nada);
 *   INV-015  subir o kill switch é livre, descer exige a passkey;
 *   INV-016  sessão, CSRF e confirmação forte;
 *   INV-023  o JavaScript da primeira carga cabe em 250 KB (gzip).
 */
import { devices, expect, test, type BrowserContext, type Page } from '@playwright/test';
import { bootstrapCode } from '../stack/cli';
import {
  expireStrongConfirmation,
  killswitchChanges,
  ledgerHead,
  triggerKillswitch,
} from '../stack/db';
import { ALFRED_URL, JARVIS_ORIGIN } from '../stack/env';
import { heal, partition } from '../stack/gate';
import { injectOrderPaid, injectOrderPaidViaLedger } from '../stack/inject';
import {
  addVirtualAuthenticator,
  expectAccessible,
  firstLoadScriptBytes,
  type VirtualAuthenticator,
} from './support';

/** Critério do T-008: o evento injetado aparece no Núcleo em menos de 2 s. */
const FEED_LATENCY_BUDGET_MS = 2_000;
/** Orçamento do §12.1: JavaScript da primeira carga, comprimido. */
const FIRST_LOAD_BUDGET_BYTES = 250 * 1024;
const CSRF = { origin: JARVIS_ORIGIN, 'x-jarvis': '1' } as const;

test.describe.configure({ mode: 'serial' });

let context: BrowserContext;
let page: Page;
let phone: VirtualAuthenticator;
/** Caminhos que o navegador pediu: prova o que foi (e o que não foi) chamado. */
const requested: string[] = [];
/** Erros de JavaScript e violações de CSP vistos no console durante todo o fluxo. */
const problems: string[] = [];

const timesCalled = (path: string): number => requested.filter((p) => p === path).length;
const orderItems = (p: Page) =>
  p.locator('[data-testid="event-item"][data-type="shopify.order.paid"]');

test.beforeAll(async ({ browser }) => {
  context = await browser.newContext({ reducedMotion: 'reduce' });
  page = await context.newPage();
  phone = await addVirtualAuthenticator(context, page);
  page.on('request', (r) => requested.push(new URL(r.url()).pathname));
  page.on('pageerror', (e) => problems.push(`pageerror: ${e.message}`));
  page.on('console', (m) => {
    // 4xx esperados (sessão ausente, confirmação forte) aparecem como "Failed to load resource": não são defeitos.
    if (m.type() === 'error' && !m.text().startsWith('Failed to load resource')) {
      problems.push(`console: ${m.text()} [${m.location().url}]`);
    }
  });
});

test.afterAll(async () => {
  await context.close();
});

test('quem não tem sessão cai no login, com CSP de nonce e sem vazar o endereço interno da Alfred', async () => {
  const response = await page.goto('/');

  expect(page.url()).toBe(`${JARVIS_ORIGIN}/login`);
  await expect(page.getByRole('heading', { name: 'Primeiro acesso' })).toBeVisible();

  const csp = response?.headers()['content-security-policy'] ?? '';
  const scriptSrc = csp.split(';').find((d) => d.trim().startsWith('script-src')) ?? '';
  expect(scriptSrc).toMatch(/'nonce-[^']+'/);
  expect(scriptSrc).toContain("'strict-dynamic'");
  expect(scriptSrc).not.toContain('unsafe-inline');
  // `'wasm-unsafe-eval'` (M12, ADR-054 ponto 3) só deixa COMPILAR WebAssembly (o detector local da palavra de ativação); o `eval` de texto
  // continua proibido: nenhum token `'unsafe-eval'` (sozinho) pode existir.
  const scriptTokens = scriptSrc.trim().split(/\s+/);
  expect(scriptTokens).not.toContain("'unsafe-eval'");
  expect(scriptTokens).toContain("'wasm-unsafe-eval'");
  expect(csp).toContain("frame-ancestors 'none'");
  expect(response?.headers()['x-frame-options']).toBe('DENY');

  const html = (await response?.text()) ?? '';
  expect(html).not.toContain(ALFRED_URL);
  expect(html).not.toContain('ALFRED_INTERNAL_URL');
});

test('a API recusa quem não tem sessão e quem vem de outra origem, pelo mesmo endereço do Jarvis', async () => {
  const anonymous = await page.request.get('/api/overview');
  expect(anonymous.status()).toBe(401);
  expect(anonymous.headers()['content-type']).toContain('application/problem+json');
  expect(await anonymous.json()).toMatchObject({ code: 'auth.session_required' });

  const forged = await page.request.post('/auth/login/options', {
    headers: { origin: 'https://evil.example', 'x-jarvis': '1' },
    data: {},
  });
  expect(forged.status()).toBe(403);
  expect(await forged.json()).toMatchObject({ code: 'auth.csrf_origin' });
});

test('login (primeiro acesso) é acessível nos dois temas', async () => {
  await expectAccessible(page, '/login (primeiro acesso)');
});

test('primeiro acesso: o código impresso no servidor registra a passkey e abre a sessão', async ({
  request,
}) => {
  const code = await bootstrapCode();

  await page.getByTestId('bootstrap-code').fill(code);
  await page.getByTestId('register-passkey').click();

  await expect(page.getByTestId('status-strip')).toBeVisible();
  expect(new URL(page.url()).pathname).toBe('/');
  const credentials = await phone.credentials();
  expect(credentials).toHaveLength(1);
  expect(credentials[0]?.isResidentCredential).toBe(true);

  // O código é de uso único: quem chega sem sessão com o mesmo código não abre uma segunda porta.
  const reuse = await request.post(`${JARVIS_ORIGIN}/auth/register/options`, {
    headers: CSRF,
    data: { bootstrapCode: code },
  });
  expect(reuse.status()).toBe(401);
});

test('o Núcleo mostra o estado verdadeiro: ambiente local, conectores falsos, ao vivo, kill switch normal', async () => {
  await expect(page.getByTestId('env-badge')).toHaveText('Local');
  await expect(page.getByTestId('connectors-badge')).toHaveAttribute('data-mode', 'fake');
  await expect(page.getByTestId('connectors-badge')).toContainText('Conectores falsos');
  await expect(page.getByTestId('connection-badge')).toHaveAttribute('data-status', 'live');
  await expect(page.getByTestId('nucleo-killswitch')).toHaveText('Normal');
  await expect(page.getByTestId('nucleo-events24h')).toHaveText(/^\d+$/);
  await expect(page.getByTestId('stale-banner')).toBeHidden();
});

test('a casca (ADR-042): barra lateral com os dois grupos, o que ainda vem sem ser link, e o caminho da tela na faixa de cima', async () => {
  await page.goto('/');
  const nav = page.getByRole('navigation', { name: 'Principal', exact: true });
  await expect(nav).toBeVisible();
  for (const [name, href] of [
    ['Núcleo', '/'],
    ['Decisões', '/decisions'],
    ['Pipeline', '/pipeline'],
    ['Criativos', '/creatives'],
    ['Anúncios', '/anuncios'],
    ['Configurações', '/settings'],
  ] as const) {
    await expect(nav.getByRole('link', { name })).toHaveAttribute('href', href);
  }
  await expect(nav.getByRole('link', { name: 'Núcleo' })).toHaveAttribute('aria-current', 'page');
  await expect(page.getByTestId('nav-new-product')).toHaveAttribute('href', '/submit');
  // O que o roteiro nomeia e ainda não existe aparece com o marco, e não é link.
  const soon = page.getByTestId('nav-soon');
  await expect(soon).toContainText('Governança');
  await expect(soon).toContainText('M7');
  await expect(soon).toContainText('Operações');
  await expect(soon).toContainText('M8');
  await expect(soon.getByRole('link')).toHaveCount(0);
  await expect(page.getByTestId('status-strip')).toContainText('Homefy/Núcleo');
  // No computador a barra inferior do celular não existe.
  await expect(page.getByRole('navigation', { name: 'Principal (celular)' })).toBeHidden();
});

test('critério do T-008: o evento injetado aparece no Núcleo em menos de 2 s', async () => {
  await expect(page.getByTestId('connection-badge')).toHaveAttribute('data-status', 'live');
  const countBefore = Number(await page.getByTestId('nucleo-events24h').innerText());
  await expect(orderItems(page)).toHaveCount(0);

  const sentAt = Date.now();
  const seq = await injectOrderPaid(context, 1);
  await expect(orderItems(page)).toHaveCount(1, { timeout: FEED_LATENCY_BUDGET_MS });
  const elapsed = Date.now() - sentAt;

  expect(elapsed).toBeLessThan(FEED_LATENCY_BUDGET_MS);
  test.info().annotations.push({
    type: 'latência do evento (seq ' + seq + ')',
    description: `${elapsed} ms`,
  });
  await expect(orderItems(page).first()).toContainText('Pedido pago');
  await expect(page.getByTestId('nucleo-events24h')).toHaveText(String(countBefore + 1));
});

test('kill switch: subir é imediato, sem passkey, e fica no Ledger', async () => {
  const head = await ledgerHead();
  const reauths = timesCalled('/auth/reauth/verify');

  await page.getByTestId('killswitch-trigger').click();
  await expect(page.getByTestId('killswitch-dialog')).toBeVisible();
  await page.getByTestId('killswitch-reason').fill('teste e2e: comportamento anormal nos pedidos');
  await page.getByTestId('killswitch-raise-3').click();
  await page.getByTestId('killswitch-confirm').click();

  await expect(page.getByTestId('killswitch-dialog')).toBeHidden();
  await expect(page.getByTestId('nucleo-killswitch')).toHaveText('Parado');
  await expect(page.getByTestId('killswitch-trigger')).toContainText('Parado');
  await expect(
    page.locator('[data-testid="event-item"][data-type="killswitch.changed"]').first(),
  ).toBeVisible();
  expect(await killswitchChanges(head)).toEqual([{ from: 0, to: 3 }]);
  expect(timesCalled('/auth/reauth/verify')).toBe(reauths); // parar é sempre livre
});

test('kill switch: baixar exige a passkey. Sem a verificação do aparelho nada muda; com ela, passa', async () => {
  await expireStrongConfirmation();
  const head = await ledgerHead();
  const reauths = timesCalled('/auth/reauth/verify');
  const signsBefore = (await phone.credentials())[0]?.signCount ?? 0;

  await page.getByTestId('killswitch-trigger').click();
  await page.getByTestId('killswitch-reason').fill('teste e2e: causa corrigida, seguro voltar');

  // O aparelho não reconhece o dono (sem biometria/PIN): a confirmação não acontece e o sistema continua parado.
  await phone.setUserVerified(false);
  await page.getByTestId('killswitch-lower-0').click();
  await expect(page.getByTestId('killswitch-error')).toBeVisible();
  await expect(page.getByTestId('nucleo-killswitch')).toHaveText('Parado');
  expect(await killswitchChanges(head)).toEqual([]);

  // O dono confirma no aparelho: a mesma ação passa, uma única passkey, e o evento entra no Ledger.
  await phone.setUserVerified(true);
  await page.getByTestId('killswitch-lower-0').click();
  await expect(page.getByTestId('killswitch-dialog')).toBeHidden();
  await expect(page.getByTestId('nucleo-killswitch')).toHaveText('Normal');
  expect(await killswitchChanges(head)).toEqual([{ from: 3, to: 0 }]);
  expect(timesCalled('/auth/reauth/verify')).toBe(reauths + 1);
  expect((await phone.credentials())[0]?.signCount).toBeGreaterThan(signsBefore);
});

test('kill switch: se um gatilho subiu o nível enquanto o dono decidia, descer é recusado (409) e nada muda', async () => {
  const head = await ledgerHead();

  // O dono sobe para 1 e vê "Sem escala".
  await page.getByTestId('killswitch-trigger').click();
  await page.getByTestId('killswitch-reason').fill('teste e2e: suspeita');
  await page.getByTestId('killswitch-raise-1').click();
  await page.getByTestId('killswitch-confirm').click();
  await expect(page.getByTestId('nucleo-killswitch')).toHaveText('Sem escala');

  // A tela fica presa na leitura antiga (como numa rede lenta) enquanto um gatilho automático sobe para 3.
  const staleOverview = await page.request.get('/api/overview');
  await page.route('**/api/overview', (route) => route.fulfill({ response: staleOverview }));
  await triggerKillswitch(3);

  await page.getByTestId('killswitch-trigger').click();
  await page.getByTestId('killswitch-reason').fill('teste e2e: achei que estava só em 1');
  await page.getByTestId('killswitch-lower-0').click();

  await expect(page.getByTestId('killswitch-notice')).toContainText('mudou');
  expect(await killswitchChanges(head)).toEqual([
    { from: 0, to: 1 },
    { from: 1, to: 3 },
  ]); // a descida não aconteceu

  // A leitura volta a ser a verdadeira: a tela mostra o nível 3 e só então o dono decide, vendo o que há.
  await page.unroute('**/api/overview');
  await page.getByTestId('killswitch-close').click();
  // G-213: a CI falhava aqui ("—" no lugar de "Parado") sem dizer por quê. Agora o teste espera a leitura verdadeira e diz o status dela;
  // o prazo cobre uma máquina lenta (as tentativas de leitura do Núcleo somam até ~7 s).
  const [reading] = await Promise.all([
    page.waitForResponse((r) => new URL(r.url()).pathname === '/api/overview', { timeout: 30_000 }),
    page.reload(),
  ]);
  expect(reading.status(), 'GET /api/overview depois do reload, com o kill switch em 3').toBe(200);
  await expect(page.getByTestId('nucleo-killswitch')).toHaveText('Parado', { timeout: 20_000 });
  await page.getByTestId('killswitch-trigger').click();
  await page.getByTestId('killswitch-reason').fill('teste e2e: gatilho conferido, seguro voltar');
  await page.getByTestId('killswitch-lower-0').click();
  await expect(page.getByTestId('nucleo-killswitch')).toHaveText('Normal');
  expect((await killswitchChanges(head)).at(-1)).toEqual({ from: 3, to: 0 });
});

test('a Alfred some do caminho: o Jarvis avisa que os dados podem estar atrasados e, ao voltar, recupera o que passou', async () => {
  const tab = await context.newPage();
  const streamQueries: string[] = [];
  tab.on('request', (r) => {
    const url = new URL(r.url());
    if (url.pathname === '/api/stream') streamQueries.push(url.search);
  });
  await tab.clock.install(); // o recuo (1…30 s) e os 30 s do aviso passam num instante, sem esperar de verdade
  await tab.goto('/');
  const badge = tab.getByTestId('connection-badge');
  await expect(badge).toHaveAttribute('data-status', 'live');
  await expect(tab.getByTestId('event-feed')).toBeVisible(); // o feed carregou: só então dá para contar
  const before = await orderItems(tab).count();

  // Um evento chega ao vivo: a página passa a guardar o último id e a levá-lo na reconexão.
  const lastSeen = await injectOrderPaid(context, 100);
  await expect(orderItems(tab)).toHaveCount(before + 1);

  // O caminho Jarvis → Alfred cai (rede, reinício): o fluxo ao vivo morre. Três eventos entram no Ledger nesse intervalo.
  await partition();
  await expect(badge).toHaveAttribute('data-status', 'reconnecting');
  for (const n of [101, 102, 103]) await injectOrderPaidViaLedger(n);
  await tab.clock.fastForward(31_000);
  await expect(badge).toHaveAttribute('data-status', 'stale');
  await expect(tab.getByTestId('stale-banner')).toBeVisible();
  await expect(orderItems(tab)).toHaveCount(before + 1); // nada chegou: a tela não inventa

  // Quem abre o Jarvis agora vê que a Alfred não responde, e não um login nem uma tela em branco.
  const fresh = await context.newPage();
  await fresh.goto('/');
  await expect(fresh.getByText('A Alfred não responde')).toBeVisible();
  await fresh.close();

  // A rede volta. A próxima tentativa reabre o fluxo com o último id e o feed alcança o Ledger.
  await heal();
  await expect(async () => {
    await tab.clock.fastForward(5_000);
    await expect(badge).toHaveAttribute('data-status', 'live', { timeout: 1_000 });
  }).toPass({ timeout: 20_000 });
  await expect(tab.getByTestId('stale-banner')).toBeHidden();
  await expect(orderItems(tab)).toHaveCount(before + 4);
  expect(streamQueries.at(-1)).toBe(`?lastEventId=${lastSeen}`);
  await tab.close();
});

test('configurações: lista a passkey e a sessão, recusa repetir o mesmo aparelho; sair revoga a sessão e a passkey volta a entrar', async () => {
  await page.goto('/settings');
  await expect(page.getByTestId('passkey-list').locator('li')).toHaveCount(1);
  await expect(page.getByTestId('session-list')).toContainText('Este aparelho');

  await page.getByTestId('add-passkey').click();
  await expect(page.getByText('Este aparelho já tem uma passkey registrada.')).toBeVisible();
  expect(await phone.credentials()).toHaveLength(1);

  const oldCookie = (await context.cookies()).find((c) => c.name === 'hfy_session');
  expect(oldCookie).toBeDefined();
  await page.getByTestId('logout').click();
  await expect(page).toHaveURL(`${JARVIS_ORIGIN}/login`);
  await expect(page.getByTestId('login-passkey')).toBeVisible(); // já existe passkey: não é "primeiro acesso"

  // O cookie antigo morreu no servidor, não só no navegador.
  const stolen = await page.request.get(`${JARVIS_ORIGIN}/api/overview`, {
    headers: { cookie: `hfy_session=${oldCookie?.value ?? ''}` },
    failOnStatusCode: false,
  });
  expect(stolen.status()).toBe(401);

  await expectAccessible(page, '/login (entrar)');
  await page.getByTestId('login-passkey').click();
  await expect(page.getByTestId('status-strip')).toBeVisible();
  expect(new URL(page.url()).pathname).toBe('/');
});

test('telas autenticadas e o diálogo do kill switch são acessíveis nos dois temas', async () => {
  await expect(page.getByTestId('connection-badge')).toHaveAttribute('data-status', 'live');
  await expectAccessible(page, '/ (Núcleo)');

  await page.getByTestId('killswitch-trigger').click();
  await expect(page.getByTestId('killswitch-dialog')).toBeVisible();
  await expectAccessible(page, '/ (diálogo do kill switch)');
  await page.keyboard.press('Escape');
  await expect(page.getByTestId('killswitch-dialog')).toBeHidden();

  await page.goto('/settings');
  await expect(page.getByTestId('passkey-list')).toBeVisible();
  await expectAccessible(page, '/settings');
});

test('orçamento: o JavaScript da primeira carga de cada tela fica em até 250 KB (gzip)', async ({
  browser,
}) => {
  const anonymous = await browser.newContext({ reducedMotion: 'reduce' });
  const sizes = {
    '/login': await firstLoadScriptBytes(anonymous, '/login', async (p) => {
      await expect(p.getByTestId('login-passkey')).toBeVisible();
    }),
    '/': await firstLoadScriptBytes(context, '/', async (p) => {
      await expect(p.getByTestId('connection-badge')).toHaveAttribute('data-status', 'live');
    }),
    '/settings': await firstLoadScriptBytes(context, '/settings', async (p) => {
      await expect(p.getByTestId('passkey-list')).toBeVisible();
    }),
  };
  await anonymous.close();

  for (const [route, bytes] of Object.entries(sizes)) {
    console.log(`JS da primeira carga de ${route}: ${(bytes / 1024).toFixed(1)} KB (gzip)`);
    test.info().annotations.push({
      type: `JS ${route}`,
      description: `${Math.round(bytes / 1024)} KB gzip`,
    });
    expect(bytes, `JavaScript de ${route}`).toBeLessThanOrEqual(FIRST_LOAD_BUDGET_BYTES);
  }
});

test('celular: recupera o acesso com o código, sem rolagem lateral e com alvos de toque grandes; revogar a sessão a derruba', async ({
  browser,
}) => {
  const mobile = await browser.newContext({ ...devices['Pixel 7'], reducedMotion: 'reduce' });
  const phoneTab = await mobile.newPage();
  await addVirtualAuthenticator(mobile, phoneTab);

  await phoneTab.goto('/');
  await expect(phoneTab).toHaveURL(`${JARVIS_ORIGIN}/login`);
  await expect(phoneTab.getByTestId('login-passkey')).toBeVisible();
  await phoneTab.getByTestId('recovery-toggle').click();
  await phoneTab.getByTestId('bootstrap-code').fill(await bootstrapCode());
  await phoneTab.getByTestId('register-passkey').click();
  await expect(phoneTab.getByTestId('status-strip')).toBeVisible();
  await expect(phoneTab.getByTestId('connection-badge')).toHaveAttribute('data-status', 'live');

  const overflow = await phoneTab.evaluate(
    () => document.documentElement.scrollWidth - window.innerWidth,
  );
  expect(overflow).toBeLessThanOrEqual(0);
  // Todo controle que o dedo precisa acertar tem pelo menos 44 px de altura.
  const tooSmall = await phoneTab
    .locator('button:visible, a[href]:visible, summary:visible, input:visible')
    .evaluateAll((elements) =>
      elements
        .map((element) => ({
          control: (element.getAttribute('data-testid') ?? element.textContent ?? '')
            .trim()
            .slice(0, 40),
          height: Math.round(element.getBoundingClientRect().height),
        }))
        .filter((control) => control.height < 44),
    );
  expect(tooSmall).toEqual([]);
  await expectAccessible(phoneTab, '/ no celular');

  // A barra inferior (ADR-042): os atalhos e o "Mais", que abre a folha com o resto; a barra lateral não existe no celular.
  const tabs = phoneTab.getByRole('navigation', { name: 'Principal (celular)' });
  await expect(tabs).toBeVisible();
  await expect(phoneTab.getByRole('navigation', { name: 'Principal', exact: true })).toBeHidden();
  await tabs.getByRole('button', { name: 'Mais' }).click();
  const sheet = phoneTab.getByTestId('tab-sheet');
  await expect(sheet.getByRole('link', { name: 'Configurações' })).toBeVisible();
  await expect(sheet.getByTestId('tab-new-product')).toBeVisible();
  await expectAccessible(phoneTab, '/ no celular com a folha "Mais"');
  await sheet.getByRole('button', { name: 'Fechar' }).click();
  await expect(sheet).toBeHidden();

  // No notebook agora há duas sessões e duas passkeys. Revogar a do celular a derruba no próximo acesso.
  await page.goto('/settings');
  await expect(page.getByTestId('passkey-list').locator('li')).toHaveCount(2);
  await expect(page.getByTestId('session-list').locator('li')).toHaveCount(2);
  await page.getByTestId('session-list').getByRole('button', { name: 'Revogar' }).click();
  await expect(page.getByTestId('session-list').locator('li')).toHaveCount(1);

  await phoneTab.reload();
  await expect(phoneTab).toHaveURL(`${JARVIS_ORIGIN}/login`);
  await mobile.close();
});

test('nenhum erro de JavaScript nem violação de CSP apareceu no console durante todo o fluxo', () => {
  expect(problems).toEqual([]);
});
