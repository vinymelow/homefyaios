/**
 * Marco M11, o estúdio de agentes de ponta a ponta (ROADMAP T-1108 e T-1109; ADR-049 §6 e §7): Chromium de verdade com passkey virtual, Jarvis em
 * build de produção, Alfred (API, agendador e AGENTES) e Postgres. O Instrutor (A10) e o agente criado rodam em modo falso (roteiro, sem modelo,
 * sem custo).
 *
 * O nome começa por `mz-` para este arquivo rodar DEPOIS de todos os outros na mesma pilha (como o do aprendizado): ele muda um agente do pacote,
 * cria um agente e o desativa.
 *
 * O arquivo prova, na ordem:
 *   - a tela Agentes: um cartão por agente; a ficha com as ferramentas lidas do código, o que o agente não tem e a recusa de desativar quem um
 *     playbook usa (dizendo qual);
 *   - "Pedir mudança" no A9: o Instrutor escreve a edição, que volta como o cartão "Aplicar esta mudança?"; "1 Sim" (passkey) a aplica;
 *   - "Criar agente": o Instrutor escreve o agente; o cartão "Criar este agente?"; aplicado, o U01 aparece, roda uma pergunta e devolve a nota;
 *   - "Desativar" (passkey): o agente para de rodar; nada se apaga;
 *   - as telas são acessíveis, cabem no orçamento de JavaScript e o console ficou limpo.
 *
 * Regras do registro que este arquivo impõe de ponta a ponta:
 *   INV-001  agente da tela só lê e sem credencial;  INV-005  saídas validadas;  INV-009  pedido, revisão, criação e desativação no Ledger;
 *   INV-011  nada muda sem o dono; desativado não roda.
 */
import { mkdirSync } from 'node:fs';
import { join } from 'node:path';
import { expect, test, type BrowserContext, type Page } from '@playwright/test';
import { bootstrapCode } from '../stack/cli';
import { ledgerHead, ledgerSince, withAdminDb } from '../stack/db';
import {
  expectAccessible,
  firstLoadScriptBytes,
  isSandboxedFrameNoise,
  registerNewDevice,
} from './support';

/** Do pedido ao cartão: a API enfileira, o processo dos agentes roda o Instrutor e a política abre o cartão. */
const INSTRUCTOR_BUDGET_MS = 90_000;
/** Do "Rodar" à nota: a fila, o agente criado e a ficha relida pelo SSE. */
const RUN_BUDGET_MS = 90_000;
const FIRST_LOAD_BUDGET_BYTES = 250 * 1024;
const CHANGE = 'Assuntos com no máximo seis palavras.';
const CREATE = 'Um agente que resume as ofertas ativas e a fase do calendário';
/** Onde guardar as capturas para o dono (opcional: só quando a variável existe). */
const SHOTS = process.env.AGENTES_SHOTS_DIR;

test.describe.configure({ mode: 'serial' });

let context: BrowserContext;
let page: Page;
const problems: string[] = [];
let ledgerBefore = 0;

const shot = async (name: string): Promise<void> => {
  if (!SHOTS) return;
  mkdirSync(SHOTS, { recursive: true });
  await page.screenshot({ path: join(SHOTS, name), fullPage: true });
};

const revisionsOf = (agent: string) =>
  withAdminDb(
    async (db) =>
      (
        await db.query<{ id: string; kind: string; decision: string | null }>(
          `SELECT r.id, r.kind, d.decision FROM agent_revisions r
             LEFT JOIN agent_revision_decisions d ON d.revision_id = r.id
            WHERE r.agent = $1 ORDER BY r.created_at`,
          [agent],
        )
      ).rows,
  );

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

test('a tela Agentes: um cartão por agente; a ficha diz o que faz, as ferramentas do código e quem não sai', async () => {
  await page.goto('/agentes');
  const grid = page.getByTestId('agents-grid');
  for (const id of ['A0', 'A1', 'A5', 'A9', 'A10']) {
    await expect(grid.getByTestId(`agent-card-${id}`)).toBeVisible();
  }
  await expect(grid.getByTestId('agent-card-A9')).toContainText('Redator de Retenção');
  await shot('1-agentes-lista.png');

  // O A1 está no PLB-SALES-001: a ficha diz por que não sai (nada de botão).
  await page.goto('/agentes/A1');
  await expect(page.getByTestId('agent-name')).toHaveText('Analista de Produto');
  await expect(page.getByTestId('agent-tools')).toContainText('fetch_page');
  await expect(page.getByTestId('disable-refused')).toContainText('PLB-SALES-001');
  await expect(page.getByTestId('disable')).toHaveCount(0);

  await page.getByRole('link', { name: 'Agentes' }).first().click();
  await grid.getByTestId('agent-card-A9').click();
  await expect(page).toHaveURL(/\/agentes\/A9$/);
  await expect(page.getByTestId('agent-name')).toHaveText('Redator de Retenção');
  await expect(page.getByTestId('agent-tools')).toContainText('get_flow_spec');
  await expect(page.getByTestId('agent-lacks')).toContainText('Credencial de escrita');
  await expect(page.getByTestId('agent-knowledge')).toBeVisible();
  await expect(page.getByTestId('agent-cost')).toBeVisible();
  await expect(page.getByTestId('agent-status')).toHaveAttribute('data-status', 'active');
});

test('"Pedir mudança" no A9: o Instrutor escreve a edição, que volta como "Aplicar esta mudança?"; Sim (passkey) a aplica', async () => {
  const before = await revisionsOf('A9');
  await page.getByTestId('request-text').fill(CHANGE);
  await page.getByTestId('request-send').click();
  await expect(page.getByTestId('request-result')).toContainText('Pedido ao Instrutor');

  const card = page.getByTestId('pending-revision');
  await expect(card).toBeVisible({ timeout: INSTRUCTOR_BUDGET_MS });
  await expect(card).toHaveAttribute('data-kind', 'edit');
  await expect(card.getByTestId('lesson-changes')).toContainText(CHANGE);
  // O cartão só responde quando a política o abriu (o SSE relê a ficha).
  await expect(card.getByTestId('lesson-approve')).toBeVisible({ timeout: INSTRUCTOR_BUDGET_MS });
  await expect(card.getByTestId('lesson-question')).toHaveText('Aplicar esta mudança?');
  await shot('3-agentes-mudanca.png');

  const requested = await ledgerSince(ledgerBefore, 'agent.requested');
  expect(requested.at(-1)).toMatchObject({
    actor: 'operator',
    subjectId: 'A9',
    payload: expect.objectContaining({ kind: 'change', channel: 'jarvis' }),
  });
  // Nada foi aplicado sozinho (INV-011).
  const proposed = (await revisionsOf('A9')).slice(before.length);
  expect(proposed).toEqual([expect.objectContaining({ kind: 'edit', decision: null })]);

  await card.getByTestId('lesson-approve').click();
  await expect(card.getByTestId('lesson-outcome')).toHaveAttribute('data-outcome', 'applied');
  const [edit] = proposed;
  expect((await revisionsOf('A9')).find((r) => r.id === edit?.id)?.decision).toBe('applied');
  const applied = await ledgerSince(ledgerBefore, 'agent.revision.applied');
  expect(applied.at(-1)).toMatchObject({ actor: 'operator', subjectId: edit?.id });
  // A ficha relida (SSE) mostra a mudança entre as que valem hoje.
  await expect(page.getByTestId('agent-lessons')).toContainText(CHANGE, {
    timeout: 10_000,
  });
  await shot('2-agentes-ficha.png');
});

test('"Criar agente": o Instrutor escreve o agente; aplicado, ele aparece e responde a uma pergunta com uma nota', async () => {
  await page.goto('/agentes');
  await page.getByTestId('create-open').click();
  await page.getByTestId('create-text').fill(CREATE);
  await page.getByTestId('create-send').click();
  await expect(page.getByTestId('create-result')).toContainText('Pedido ao Instrutor');

  const card = page.getByTestId('pending-revision');
  await expect(card).toHaveAttribute('data-kind', 'create', { timeout: INSTRUCTOR_BUDGET_MS });
  await expect(card.getByTestId('lesson-approve')).toBeVisible({ timeout: INSTRUCTOR_BUDGET_MS });
  await expect(card.getByTestId('lesson-question')).toHaveText('Criar este agente?');
  const [created] = await revisionsOf('U01');
  expect(created).toMatchObject({ kind: 'create', decision: null });

  await card.getByTestId('lesson-approve').click();
  await expect(card.getByTestId('lesson-outcome')).toHaveAttribute('data-outcome', 'applied');
  const registry = await withAdminDb(
    async (db) =>
      (
        await db.query(
          `SELECT agent, action, output_contract FROM agent_registry WHERE revision_id = $1`,
          [created?.id],
        )
      ).rows,
  );
  expect(registry).toEqual([{ agent: 'U01', action: 'created', output_contract: 'AgentNote' }]);
  expect((await ledgerSince(ledgerBefore, 'agent.created')).at(-1)).toMatchObject({
    actor: 'operator',
    subjectId: 'U01',
  });

  await expect(page.getByTestId('agent-card-U01')).toBeVisible({ timeout: 10_000 });
  await page.getByTestId('agent-card-U01').click();
  await expect(page.getByTestId('agent-tools')).toContainText('get_active_offers');
  await expect(page.getByTestId('agent-lacks')).toContainText('só roda quando você pede');
  await page.getByTestId('run-question').fill('O que está ativo hoje?');
  await page.getByTestId('run-send').click();
  await expect(page.getByTestId('run-result')).toContainText('Rodando');
  await expect(page.getByTestId('agent-task-note')).toContainText('Sobre: O que está ativo hoje?', {
    timeout: RUN_BUDGET_MS,
  });

  // A tarefa é do U01, sem produto, assinada por ele, só com as ferramentas de leitura do catálogo.
  const task = await withAdminDb(
    async (db) =>
      (
        await db.query<{ status: string; product_id: string | null }>(
          `SELECT status, product_id FROM agent_tasks WHERE agent = 'U01' ORDER BY created_at DESC LIMIT 1`,
        )
      ).rows[0],
  );
  expect(task).toEqual({ status: 'succeeded', product_id: null });
  expect((await ledgerSince(ledgerBefore, 'agent.task.finished')).at(-1)).toMatchObject({
    actor: 'agent:U01',
  });
});

test('"Desativar" (passkey): o agente para de rodar e nada se apaga', async () => {
  await page.getByTestId('disable').click();
  await page.getByTestId('disable-confirm').click();
  await expect(page.getByTestId('agent-status')).toHaveAttribute('data-status', 'disabled');
  await expect(page.getByTestId('run-send')).toBeDisabled();
  const rows = await withAdminDb(
    async (db) =>
      (
        await db.query<{ action: string }>(
          `SELECT action FROM agent_registry WHERE agent = 'U01' ORDER BY created_at`,
        )
      ).rows,
  );
  expect(rows.map((r) => r.action)).toEqual(['created', 'disabled']);
  expect((await ledgerSince(ledgerBefore, 'agent.disabled')).at(-1)).toMatchObject({
    actor: 'operator',
    subjectId: 'U01',
  });
  // A ficha, as tarefas e o histórico ficam.
  await expect(page.getByTestId('agent-task-note')).toBeVisible();
  await expect(page.getByTestId('enable')).toBeVisible();
});

test('as telas são acessíveis nos dois temas, cabem no orçamento de JavaScript e o console ficou limpo', async () => {
  await page.goto('/agentes');
  await expect(page.getByTestId('agents-grid')).toBeVisible();
  await expectAccessible(page, 'Agentes');
  await page.goto('/agentes/U01');
  await expect(page.getByTestId('agent-name')).toBeVisible();
  await expectAccessible(page, 'Ficha do agente');
  const bytes = await firstLoadScriptBytes(context, '/agentes', async (p) => {
    await expect(p.getByTestId('agents-grid')).toBeVisible();
  });
  console.log(`JS da primeira carga de /agentes: ${(bytes / 1024).toFixed(1)} KB (gzip)`);
  expect(bytes, 'JavaScript da tela Agentes').toBeLessThanOrEqual(FIRST_LOAD_BUDGET_BYTES);
  expect(problems).toEqual([]);
});
