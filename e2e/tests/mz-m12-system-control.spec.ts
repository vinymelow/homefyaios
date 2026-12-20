/**
 * Marco M12, a app de duas abas de ponta a ponta (ROADMAP T-1202, T-1206, T-1207; ADR-054): Chromium de verdade com passkey virtual, Jarvis em
 * build de produção, Alfred (API, agendador, agentes), Postgres de verdade. A pilha sobe com a barra ANTIGA (`JARVIS_LAYOUT=classic`), então este
 * arquivo liga o modo voz (o padrão da app) pelo cookie `jarvis.layout` e, no fim, prova a reserva voltando ao classic.
 *
 * O arquivo prova, na ordem:
 *   - a home Jarvis: o anel com o estado escrito (em espera, cartão pendente, parado), as exceções, a transcrição e "o que os agentes estão fazendo";
 *   - a nova barra (Jarvis, Painel, System Control, Ajustes; ADR-069) e o menu Ajustes com as telas de operação; no celular, quatro abas e nenhuma rolagem lateral;
 *   - o System Control: sete blocos na ordem, cada número com valor ou "sem dados" (INV-011), cada bloco abrindo a sua vista;
 *   - um produto que o Analista para (KIT_ONLY) vira CARTÃO no Research em vez de travar em silêncio, e aprová-lo do System Control cai no Ledger
 *     (`approval.decided`) e pede a repetição da execução (`run.control_requested`, INV-009);
 *   - `JARVIS_LAYOUT=classic` (aqui, o cookie `classic`) devolve a barra antiga com o Núcleo na raiz;
 *   - as telas são acessíveis nos dois temas, cabem no orçamento de JavaScript e o console ficou limpo.
 *
 * Regras do registro que este arquivo impõe de ponta a ponta:
 *   INV-002  o cartão do resultado é só de aprovação: nenhum executor;   INV-009  a decisão e o pedido de repetição no Ledger;
 *   INV-011  número sem dado diz "sem dados"; o produto parado não anda sozinho;   INV-023  o JavaScript da primeira carga cabe em 250 KB.
 */
import { mkdirSync } from 'node:fs';
import { randomUUID } from 'node:crypto';
import { join } from 'node:path';
import { DEPARTMENT_IDS } from '@homefy/contracts';
import { devices, expect, test, type BrowserContext, type Page } from '@playwright/test';
import { bootstrapCode } from '../stack/cli';
import { latestRun, ledgerHead, ledgerSince, proposalsOf } from '../stack/db';
import { JARVIS_ORIGIN } from '../stack/env';
import {
  expectAccessible,
  firstLoadScriptBytes,
  isSandboxedFrameNoise,
  registerNewDevice,
} from './support';

const FIRST_LOAD_BUDGET_BYTES = 250 * 1024;
const PIPELINE_BUDGET_MS = 240_000;
const LINT_BRUSH = 'https://supplier.example/item/lint-brush';

test.describe.configure({ mode: 'serial' });

let context: BrowserContext;
let page: Page;
const problems: string[] = [];
let kitProductId = '';
let outcomeCode = 0;

/** O nome do link sem o contador de cartões abertos que a barra põe ao lado. */
const names = (text: string): string => text.replace(/\d+$/, '').trim();

const sameApi = (): { headers: Record<string, string> } => ({
  headers: { origin: JARVIS_ORIGIN, 'x-jarvis': '1', 'idempotency-key': randomUUID() },
});

/** O modo da casca deste navegador (M12): o cookie vence o `JARVIS_LAYOUT` do processo. */
async function setLayout(ctx: BrowserContext, layout: 'voice' | 'classic'): Promise<void> {
  await ctx.addCookies([
    { name: 'jarvis.layout', value: layout, domain: 'localhost', path: '/', sameSite: 'Lax' },
  ]);
}

async function shot(name: string, target: Page = page): Promise<void> {
  const dir = process.env.E2E_SCREENSHOTS_DIR;
  if (!dir) return;
  mkdirSync(dir, { recursive: true });
  await target.screenshot({ path: join(dir, name), fullPage: true });
}

test.beforeAll(async ({ browser }) => {
  context = await browser.newContext({ reducedMotion: 'reduce' });
  page = await context.newPage();
  page.on('pageerror', (e) => problems.push(`pageerror: ${e.message}`));
  page.on('console', (m) => {
    if (
      m.type() === 'error' &&
      !m.text().startsWith('Failed to load resource') &&
      !isSandboxedFrameNoise(m.text())
    ) {
      problems.push(`console: ${m.text()} [${m.location().url}]`);
    }
  });
  await registerNewDevice(context, page, bootstrapCode);
  await setLayout(context, 'voice');
});

test.afterAll(async () => {
  await context.close();
});

test('a home Jarvis: o anel diz o estado em texto, só as exceções aparecem, e o feed mostra o que os agentes fazem', async () => {
  await page.goto('/');
  await expect(page.getByRole('heading', { name: 'Jarvis', level: 1 })).toBeVisible();
  const ring = page.getByTestId('jarvis-ring');
  await expect(ring).toBeVisible();
  // Nenhum cartão aberto nesta pilha nova e o kill switch em 0: em espera, com o texto no centro (estado nunca é só cor).
  await expect(ring).toHaveAttribute('data-jarvis-state', /standby|card_pending|executing/);
  await expect(ring.getByRole('img')).toHaveAccessibleName(/em espera|cart(ão|ões)|executando/i);
  await expect(page.getByTestId('jarvis-exceptions')).toBeVisible();
  await expect(page.getByTestId('jarvis-transcript')).toContainText('Nada dito ainda');
  await expect(page.getByRole('heading', { name: 'O que os agentes estão fazendo' })).toBeVisible();
  // A voz é a de sempre (ADR-040): o painel está na home, com o estado que a Alfred informa.
  // (O botão de voz da faixa de status monta outro painel, fechado, no seu diálogo: conta o da home, dentro do conteúdo.)
  await expect(page.locator('#conteudo').getByTestId('voice-fake-badge')).toBeVisible();
  await shot('jarvis-home.png');
  await expectAccessible(page, '/ (Jarvis)');
});

test('a barra nova: Jarvis, Painel, System Control e Ajustes; o menu Ajustes leva às telas de operação e o caminho da faixa diz a tela', async () => {
  const nav = page.getByRole('navigation', { name: 'Principal' });
  await expect(nav).toHaveAttribute('data-layout', 'voice');
  const links = nav.getByRole('link');
  await expect(links).toHaveCount(4);
  expect((await links.allTextContents()).map(names)).toEqual([
    'Jarvis',
    'Painel',
    'System Control',
    'Ajustes',
  ]);
  await expect(page.getByTestId('nav-soon')).toBeHidden();

  // ADR-069: o Painel abre e, sem Shopify nesta pilha, diz que falta conectar em vez de mostrar zeros como venda nenhuma.
  await nav.getByRole('link', { name: 'Painel' }).click();
  await expect(page).toHaveURL(`${JARVIS_ORIGIN}/painel`);
  await expect(page.getByRole('heading', { name: 'Painel', level: 1 })).toBeVisible();
  await expect(page.getByTestId('dashboard')).toBeVisible();
  await expect(page.getByTestId('tile-margin')).toBeVisible();
  await shot('painel.png');
  await expectAccessible(page, '/painel');

  await nav.getByRole('link', { name: 'Ajustes' }).click();
  await expect(page).toHaveURL(`${JARVIS_ORIGIN}/ajustes`);
  await expect(page.getByRole('heading', { name: 'Ajustes', level: 1 })).toBeVisible();
  const menu = page.getByTestId('ajustes-menu');
  for (const [id, href] of [
    ['agents', '/agentes'],
    ['connections', '/conexoes'],
    ['settings', '/settings'],
    ['library', '/biblioteca'],
    ['pipeline', '/pipeline'],
    ['decisions', '/decisions'],
    ['nucleo', '/nucleo'],
  ] as const) {
    await expect(menu.getByTestId(`ajustes-${id}`)).toHaveAttribute('href', href);
  }
  await expect(page.getByTestId('status-strip').locator('p > strong').first()).toHaveText(
    'Ajustes',
  );
  await shot('ajustes-menu.png');
  await expectAccessible(page, '/ajustes');

  // As telas continuam existindo como vistas: o Núcleo antigo abre do menu, inteiro.
  await menu.getByTestId('ajustes-nucleo').click();
  await expect(page).toHaveURL(`${JARVIS_ORIGIN}/nucleo`);
  await expect(page.getByTestId('nucleo-blocks')).toBeVisible();
  await expect(page.getByTestId('status-strip').locator('p > strong').first()).toHaveText('Núcleo');
});

test('o System Control: sete blocos na ordem, cada número com valor ou "sem dados" (INV-011), e cada bloco abre a sua vista', async () => {
  await page.goto('/system-control');
  await expect(page.getByRole('heading', { name: 'System Control', level: 1 })).toBeVisible();
  const blocks = page.getByTestId('sc-department');
  await expect(blocks).toHaveCount(DEPARTMENT_IDS.length);
  const ids = await blocks.evaluateAll((nodes) =>
    nodes.map((n) => n.getAttribute('data-department')),
  );
  expect(ids).toEqual([...DEPARTMENT_IDS]);

  const numbers = page.getByTestId('sc-number');
  expect(await numbers.count()).toBeGreaterThanOrEqual(DEPARTMENT_IDS.length * 3);
  for (const text of await numbers.locator('dd').first().allTextContents())
    expect(text.trim()).not.toBe('');
  // Nenhuma métrica de anúncio foi ingerida nesta pilha: o bloco de teste diz "sem dados", nunca zero inventado.
  const adsBlock = page.locator('[data-testid="sc-department"][data-department="ads_test"]');
  await expect(adsBlock.locator('[data-testid="sc-number"][data-key="cpa"]')).toContainText(
    'sem dados',
  );
  await expect(adsBlock.locator('[data-testid="sc-number"][data-key="cpa"]')).toHaveAttribute(
    'data-empty',
    'true',
  );
  // A contagem de produtos no funil é um dado real (contar é possível), então vem um número.
  const research = page.locator('[data-testid="sc-department"][data-department="research"]');
  await expect(
    research.locator('[data-testid="sc-number"][data-key="in_funnel"] dd').first(),
  ).toHaveText(/^\d+$/);

  // Cada bloco abre a vista de hoje.
  const views = await page
    .getByTestId('sc-open-view')
    .evaluateAll((nodes) => nodes.map((n) => n.getAttribute('href')));
  expect(views).toEqual([
    '/descoberta',
    '/biblioteca',
    '/pipeline',
    '/creatives',
    '/anuncios',
    '/anuncios',
    '/email',
  ]);
  await shot('system-control.png');
  await expectAccessible(page, '/system-control');
});

test('um produto que o Analista para (KIT_ONLY) vira cartão no Research, em vez de travar em silêncio', async () => {
  test.setTimeout(PIPELINE_BUDGET_MS + 60_000);
  const response = await page.request.post('/api/products', {
    ...sameApi(),
    data: {
      sourceUrl: `${LINT_BRUSH}?e2e=${randomUUID()}`,
      supplier: 'CJ',
      unitCostCents: 180,
      shippingCostCents: 110,
    },
  });
  expect(response.status(), await response.text()).toBe(201);
  kitProductId = ((await response.json()) as { productId: string }).productId;

  await expect
    .poll(async () => (await latestRun(kitProductId))?.state, {
      timeout: PIPELINE_BUDGET_MS,
      intervals: [1_000],
    })
    .toBe('blocked');
  expect((await latestRun(kitProductId))?.blockReason).toBe('decision_kit_only');
  // A proposta do resultado nasceu com a parada; a política abre o cartão (nunca libera sozinha).
  await expect
    .poll(
      async () =>
        (await proposalsOf(kitProductId)).find((p) => p.actionType === 'product.resolve_outcome')
          ?.status,
      { timeout: 60_000, intervals: [1_000] },
    )
    .toBe('awaiting_approval');

  await page.goto('/system-control');
  const research = page.locator('[data-testid="sc-department"][data-department="research"]');
  const card = research
    .locator('[data-testid="sc-card"]')
    .filter({ hasText: 'Resolver o que travou o produto' })
    // Numa execução completa o cartão do NEEDS_DATA do m5a ainda está aberto no Research: este é o do piso de preço (KIT_ONLY).
    .filter({ hasText: 'Piso de preço' });
  await expect(card).toBeVisible({ timeout: 30_000 });
  await expect(card.getByTestId('sc-outcome')).toContainText('Piso de preço');
  outcomeCode = Number(await card.getAttribute('data-code'));
  expect(outcomeCode).toBeGreaterThan(0);
  // Nenhum outro bloco tem este cartão (o departamento sai do resumo, não da ordem de chegada).
  await expect(page.locator(`[data-testid="sc-card"][data-code="${outcomeCode}"]`)).toHaveCount(1);
  // O anel da home passa a "cartão pendente".
  await page.goto('/');
  await expect(page.getByTestId('jarvis-ring')).toHaveAttribute(
    'data-jarvis-state',
    /card_pending|executing/,
  );
  await expect(page.getByTestId('jarvis-exception-cards')).toContainText(/cart(ão|ões) espera/);
});

test('aprovar o cartão do System Control: a decisão cai no Ledger e a repetição da execução é pedida (nada executa, INV-002)', async () => {
  const head = await ledgerHead();
  await page.goto('/system-control');
  const card = page.locator(`[data-testid="sc-card"][data-code="${outcomeCode}"]`);
  await expect(card).toBeVisible();
  await card.getByTestId('sc-approve').click(); // arma
  const confirm = card.getByTestId('sc-confirm');
  await expect(confirm).toBeFocused();
  await expect(confirm).toHaveText('Confirmar aprovação');
  expect((await ledgerSince(head, 'approval.decided')).length).toBe(0); // armar não decide
  await confirm.click();
  await expect(card).toHaveCount(0, { timeout: 30_000 }); // o cartão saiu do bloco: já não espera o dono

  const decided = (await ledgerSince(head, 'approval.decided')).filter(
    (e) => (e.payload as { shortCode: number }).shortCode === outcomeCode,
  );
  expect(decided).toHaveLength(1);
  expect(decided[0]?.payload).toMatchObject({ decision: 'approve', via: 'jarvis' });
  const retry = (await ledgerSince(head, 'run.control_requested')).filter(
    (e) => e.subjectId === kitProductId,
  );
  expect(retry).toHaveLength(1);
  expect(retry[0]?.payload).toMatchObject({ command: 'retry' });
  // Nenhuma ação de executor: a aprovação é o efeito.
  expect((await ledgerSince(head, 'action.started')).length).toBe(0);
  // O orquestrador cumpriu o pedido (o produto continua sem kit, então o Analista para de novo e um cartão novo nasce).
  await expect
    .poll(
      async () =>
        (await ledgerSince(head, 'run.control_resolved')).filter(
          (e) => e.subjectId === kitProductId,
        ).length,
      { timeout: 60_000, intervals: [1_000] },
    )
    .toBe(1);
});

test('celular: quatro abas (Jarvis, Painel, System Control, Ajustes), sem rolagem lateral e com alvos de toque grandes', async ({
  browser,
}) => {
  const mobile = await browser.newContext({ ...devices['Pixel 7'], reducedMotion: 'reduce' });
  await setLayout(mobile, 'voice');
  const tab = await mobile.newPage();
  await registerNewDevice(mobile, tab, bootstrapCode);
  await tab.goto('/system-control');
  const bar = tab.getByRole('navigation', { name: 'Principal (celular)' });
  await expect(bar).toBeVisible();
  expect((await bar.getByRole('link').allTextContents()).map(names)).toEqual([
    'Jarvis',
    'Painel',
    'System Control',
    'Ajustes',
  ]);
  await expect(bar.getByRole('button', { name: 'Mais' })).toHaveCount(0);
  const overflow = await tab.evaluate(
    () => document.documentElement.scrollWidth - document.documentElement.clientWidth,
  );
  expect(overflow).toBeLessThanOrEqual(0);
  for (const link of await bar.getByRole('link').all()) {
    const box = await link.boundingBox();
    expect(box?.height ?? 0).toBeGreaterThanOrEqual(44);
  }
  await expect(tab.getByTestId('sc-department')).toHaveCount(DEPARTMENT_IDS.length);
  await mobile.close();
});

test('JARVIS_LAYOUT=classic (a reserva do M12): a barra antiga volta, com o Núcleo na raiz e os quatro atalhos no celular', async ({
  browser,
}) => {
  await setLayout(context, 'classic');
  await page.goto('/');
  await expect(page.getByRole('heading', { name: 'Núcleo', level: 1 })).toBeVisible();
  await expect(page.getByTestId('nucleo-blocks')).toBeVisible();
  const nav = page.getByRole('navigation', { name: 'Principal' });
  await expect(nav).toHaveAttribute('data-layout', 'classic');
  expect((await nav.getByRole('link').allTextContents()).map(names)).toEqual([
    'Núcleo',
    'Painel',
    'Decisões',
    'Pipeline',
    'Descoberta',
    'Criativos',
    'Anúncios',
    'E-mail',
    // M15 (ADR-073): a tela Social (comentário → direct).
    'Social',
    'Biblioteca',
    'Agentes',
    'Conexões',
    'Configurações',
  ]);
  await expect(page.getByTestId('nav-soon')).toBeVisible();
  // Sem o cookie vale o ambiente da pilha (`JARVIS_LAYOUT=classic`): o mesmo resultado.
  await context.clearCookies({ name: 'jarvis.layout' });
  await page.goto('/');
  await expect(nav).toHaveAttribute('data-layout', 'classic');

  const mobile = await browser.newContext({ ...devices['Pixel 7'], reducedMotion: 'reduce' });
  await setLayout(mobile, 'classic');
  const tab = await mobile.newPage();
  await registerNewDevice(mobile, tab, bootstrapCode);
  await tab.goto('/');
  const bar = tab.getByRole('navigation', { name: 'Principal (celular)' });
  expect((await bar.getByRole('link').allTextContents()).map(names)).toEqual([
    'Núcleo',
    'Decisões',
    'Pipeline',
    'Criativos',
  ]);
  await expect(bar.getByRole('button', { name: 'Mais' })).toBeVisible();
  await mobile.close();
  await setLayout(context, 'voice');
});

test('orçamento: o JavaScript da primeira carga da home Jarvis e do System Control fica em até 250 KB (gzip)', async () => {
  const sizes = {
    '/': await firstLoadScriptBytes(context, '/', async (p) => {
      await expect(p.getByTestId('jarvis-ring')).toBeVisible();
    }),
    '/system-control': await firstLoadScriptBytes(context, '/system-control', async (p) => {
      await expect(p.getByTestId('sc-departments')).toBeVisible();
    }),
    '/ajustes': await firstLoadScriptBytes(context, '/ajustes', async (p) => {
      await expect(p.getByTestId('ajustes-menu')).toBeVisible();
    }),
  };
  for (const [route, bytes] of Object.entries(sizes)) {
    console.log(`JS da primeira carga de ${route}: ${(bytes / 1024).toFixed(1)} KB (gzip)`);
    test.info().annotations.push({
      type: `JS ${route}`,
      description: `${Math.round(bytes / 1024)} KB gzip`,
    });
    expect(bytes, `JavaScript de ${route}`).toBeLessThanOrEqual(FIRST_LOAD_BUDGET_BYTES);
  }
});

test('nenhum erro de JavaScript nem violação de CSP apareceu no console durante todo o fluxo', () => {
  expect(problems).toEqual([]);
});
