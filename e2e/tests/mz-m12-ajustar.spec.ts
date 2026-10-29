/**
 * Marco M12, "Aprovar ou Ajustar" de ponta a ponta (ROADMAP T-1212; ADR-055 §2 e §3): Chromium de verdade com passkey virtual, Jarvis em build
 * de produção, Alfred (API, agendador, AGENTES) e Postgres. O A9 e o Instrutor (A10) rodam em modo falso (roteiro, sem modelo, sem custo).
 *
 * O nome começa por `mz-` para rodar DEPOIS dos outros na mesma pilha (ele cria rascunhos de e-mail). Usa o fluxo `winback`, diferente do
 * `abandoned_checkout` do `mz-m11-learning`, para os dois não se atrapalharem.
 *
 * O arquivo prova, na ordem:
 *   - o botão da entrega agora é **Ajustar** (o caminho de "Reportar falha", ADR-049), não "Reportar falha";
 *   - ao ajustar o rascunho: `delivery.adjusted` no Ledger com `round` 1 e uma linha em `delivery_adjustments` (o departamento vem do agente, A9);
 *   - a entrega volta ao A9, que escreve a versão 2 com a queixa; o dono aprova ("colei no Klaviyo") e o Instrutor propõe a lição (reuso do M11);
 *   - o System Control (modo voz) mostra, no bloco Retention, "Ajustes por entrega (30 dias)" com um número (não "sem dados") depois do ciclo;
 *   - a tela é acessível e o console ficou limpo.
 *
 * Regras do registro: INV-009 (o ajuste e a lição no Ledger); INV-011 (número só com dado); ADR-055 §2 (entrega não se rejeita, se ajusta).
 */
import { expect, test, type BrowserContext, type Page } from '@playwright/test';
import { bootstrapCode } from '../stack/cli';
import { ledgerHead, ledgerSince, withAdminDb } from '../stack/db';
import { expectAccessible, isSandboxedFrameNoise, registerNewDevice } from './support';

const DRAFT_BUDGET_MS = 90_000;
const LESSON_BUDGET_MS = 90_000;
const FLOW = 'post_purchase_review';
const ADJUST = 'O tom está frio. Escreva mais caloroso, sem urgência falsa.';

test.describe.configure({ mode: 'serial' });

let context: BrowserContext;
let page: Page;
const problems: string[] = [];
let ledgerBefore = 0;

interface DraftRow {
  id: string;
  version: number;
}
const drafts = () =>
  withAdminDb(
    async (db) =>
      (
        await db.query<DraftRow>(
          `SELECT id, version FROM retention_drafts WHERE flow = $1 ORDER BY version`,
          [FLOW],
        )
      ).rows,
  );

/** Põe o cookie do modo voz para este navegador (a pilha sobe em `classic`; o System Control é do modo voz). */
async function voiceLayout(ctx: BrowserContext): Promise<void> {
  await ctx.addCookies([
    { name: 'jarvis.layout', value: 'voice', domain: 'localhost', path: '/', sameSite: 'Lax' },
  ]);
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
  ledgerBefore = await ledgerHead();
});

test.afterAll(async () => {
  await context.close();
});

test('o botão da entrega é "Ajustar"; ajustar grava delivery.adjusted (round 1) e a entrega volta ao A9', async () => {
  await page.goto('/email');
  await page.getByTestId(`request-${FLOW}`).click();
  await expect
    .poll(async () => (await drafts()).length, {
      timeout: DRAFT_BUDGET_MS,
      intervals: [1_000],
      message: 'a versão 1 não foi gravada',
    })
    .toBe(1);

  // ADR-055 §2: o botão da entrega diz "Ajustar" (não "Reportar falha").
  const button = page.getByTestId(`report-draft-${FLOW}`);
  await expect(button).toContainText('Ajustar');
  await button.click();
  await expect(page.getByTestId(`report-dialog-draft-${FLOW}`)).toBeVisible();
  await page.getByTestId(`report-text-draft-${FLOW}`).fill(ADJUST);
  await page.getByTestId(`report-send-draft-${FLOW}`).click();
  await expect(page.getByTestId(`report-result-draft-${FLOW}`)).toContainText('Anotado');

  const [v1] = await drafts();
  // ADR-055 §3: cada "Ajustar" é um round, com o evento e a linha em delivery_adjustments.
  const adjusted = await ledgerSince(ledgerBefore, 'delivery.adjusted');
  expect(adjusted).toHaveLength(1);
  expect(adjusted[0]).toMatchObject({
    actor: 'operator',
    subjectType: 'owner_feedback',
    payload: { agent: 'A9', department: 'retention', round: 1, line: `retention:${FLOW}` },
  });
  const row = await withAdminDb(
    async (db) =>
      (
        await db.query(
          `SELECT agent, department, round, line FROM delivery_adjustments WHERE line = $1`,
          [`retention:${FLOW}`],
        )
      ).rows[0],
  );
  expect(row).toMatchObject({ agent: 'A9', department: 'retention', round: 1 });

  // a entrega volta ao A9: a versão 2 nasce com a queixa.
  await expect
    .poll(async () => (await drafts()).length, {
      timeout: DRAFT_BUDGET_MS,
      intervals: [1_000],
      message: 'a versão 2 não foi gravada',
    })
    .toBe(2);
  expect(v1).toBeTruthy();
});

test('o dono aprova a versão 2: o Instrutor propõe a lição (o ciclo da ADR-049 segue valendo)', async () => {
  await page.getByTestId(`mark-pasted-${FLOW}`).click();
  await expect(page.getByTestId(`pasted-${FLOW}`)).toContainText('Colado no Klaviyo');

  await expect
    .poll(async () => (await ledgerSince(ledgerBefore, 'lesson.proposed')).length, {
      timeout: LESSON_BUDGET_MS,
      intervals: [1_000],
      message: 'a lição não foi proposta',
    })
    .toBeGreaterThanOrEqual(1);
  const proposed = await ledgerSince(ledgerBefore, 'lesson.proposed');
  expect(proposed.some((e) => (e.payload as { agent?: string }).agent === 'A9')).toBe(true);
});

test('o System Control mostra "Ajustes por entrega (30 dias)" no bloco Retention, com um número (não "sem dados")', async () => {
  await voiceLayout(context);
  await page.goto('/system-control');
  const block = page.locator('[data-testid="sc-department"][data-department="retention"]');
  await expect(block).toBeVisible();
  const adjustNumber = block.locator('[data-testid="sc-number"][data-key="adjust_rounds"]');
  await expect(adjustNumber).toBeVisible();
  // depois do ciclo (1 ajuste, 1 "colei no Klaviyo"): há dado, então não é "sem dados", e mostra a meta 0.
  await expect(adjustNumber).not.toContainText('sem dados');
  await expect(adjustNumber).toContainText('meta 0');
});

test('a tela do System Control é acessível e o console ficou limpo', async () => {
  await expectAccessible(page, 'system-control-ajustar');
  expect(problems, problems.join('\n')).toEqual([]);
});
