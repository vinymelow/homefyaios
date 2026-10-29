/**
 * Marco M11, o ciclo de aprendizado de ponta a ponta (ROADMAP T-1104 a T-1107; ADR-049): Chromium de verdade com passkey virtual, Jarvis em build
 * de produção, Alfred (API, agendador e AGENTES) e Postgres. O A9 e o Instrutor (A10) rodam em modo falso (roteiro, sem modelo, sem custo).
 *
 * O nome começa por `mz-` para este arquivo rodar DEPOIS de todos os outros na mesma pilha: ele cria rascunhos de e-mail, e o spec do M7 espera a
 * tela E-mail vazia.
 *
 * O arquivo prova, na ordem:
 *   - "Reportar falha" no rascunho: a queixa vai ao Ledger e a entrega volta ao A9, que escreve a versão 2 com a queixa como instrução do dono
 *     (a citação dela fica em `untrusted`, INV-004);
 *   - o dono aprova a versão 2 ("colei no Klaviyo"): o vigia chama o Instrutor, que propõe UMA lição; a política abre o cartão "Aprender isto?";
 *   - "1 Sim" no Jarvis (com a passkey): a regressão roda, a lição é aplicada, o caso de teste é gravado e o evento vai ao Ledger;
 *   - a próxima tarefa do A9 roda com a camada: o `prompt_version` muda e a revisão está nela;
 *   - a tela da lição é acessível e o console ficou limpo.
 *
 * Regras do registro que este arquivo impõe de ponta a ponta:
 *   INV-001  o Instrutor só propõe; aplicar é do dono;  INV-004  o que o dono cita continua dado;  INV-005  saídas validadas;
 *   INV-009  queixa, lição, decisão e aplicação no Ledger;  INV-011  nada se aplica sem o dono.
 */
import { expect, test, type BrowserContext, type Page } from '@playwright/test';
import { bootstrapCode } from '../stack/cli';
import { ledgerHead, ledgerSince, withAdminDb } from '../stack/db';
import { expectAccessible, isSandboxedFrameNoise, registerNewDevice } from './support';

/** Do clique ao rascunho: a API enfileira, o processo dos agentes consome e o A9 escreve. */
const DRAFT_BUDGET_MS = 90_000;
/** Da aprovação ao cartão: o despachante, o vigia, o Instrutor e a política. */
const LESSON_BUDGET_MS = 90_000;
const FLOW = 'abandoned_checkout';
const COMPLAINT = 'O assunto "Last chance!!!" grita. Escreva calmo, sem urgência.';

test.describe.configure({ mode: 'serial' });

let context: BrowserContext;
let page: Page;
const problems: string[] = [];
let ledgerBefore = 0;

interface DraftRow {
  id: string;
  version: number;
  task: string;
  prompt_version: string;
  task_input: {
    taskInput: { ownerFeedback: { ownerInstruction: string; quotes: unknown }[] };
    prompt?: { revisions: string[] };
  };
}

const drafts = () =>
  withAdminDb(
    async (db) =>
      (
        await db.query<DraftRow>(
          `SELECT d.id, d.version, d.produced_by_task AS task, t.prompt_version, t.input AS task_input
             FROM retention_drafts d JOIN agent_tasks t ON t.id = d.produced_by_task
            WHERE d.flow = $1 ORDER BY d.version`,
          [FLOW],
        )
      ).rows,
  );

const lessonCards = () =>
  withAdminDb(
    async (db) =>
      (
        await db.query<{ short_code: number; revision_id: string; status: string }>(
          `SELECT a.short_code, p.payload ->> 'revisionId' AS revision_id, p.status
             FROM proposals p JOIN approvals a ON a.proposal_id = p.id
            WHERE p.action_type = 'agent.apply_revision' ORDER BY p.created_at`,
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

test('reportar falha no rascunho: a queixa vai ao Ledger e o A9 escreve a versão 2 com ela', async () => {
  await page.goto('/email');
  await page.getByTestId(`request-${FLOW}`).click();
  await expect
    .poll(async () => (await drafts()).length, {
      timeout: DRAFT_BUDGET_MS,
      intervals: [1_000],
      message: 'a versão 1 não foi gravada',
    })
    .toBe(1);
  await expect(page.getByTestId(`draft-${FLOW}`)).toContainText('Versão 1');

  await page.getByTestId(`report-draft-${FLOW}`).click();
  await expect(page.getByTestId(`report-dialog-draft-${FLOW}`)).toBeVisible();
  await page.getByTestId(`report-text-draft-${FLOW}`).fill(COMPLAINT);
  await page.getByTestId(`report-send-draft-${FLOW}`).click();
  await expect(page.getByTestId(`report-result-draft-${FLOW}`)).toContainText(
    'Pedi uma versão nova ao Redator de Retenção',
  );

  const [v1] = await drafts();
  const reported = await ledgerSince(ledgerBefore, 'feedback.reported');
  expect(reported).toHaveLength(1);
  expect(reported[0]).toMatchObject({ actor: 'operator', subjectType: 'owner_feedback' });
  const feedback = await withAdminDb(
    async (db) =>
      (
        await db.query(
          'SELECT target_kind, target_id, agent, text, channel FROM owner_feedback WHERE id = $1',
          [reported[0]?.subjectId],
        )
      ).rows[0],
  );
  expect(feedback).toEqual({
    target_kind: 'retention_draft',
    target_id: v1?.id,
    agent: 'A9',
    text: COMPLAINT,
    channel: 'jarvis',
  });

  // A versão 2 nasce do pedido que a queixa fez, e a tarefa leva a queixa como instrução do dono (a citação fica fora dela).
  await expect
    .poll(async () => (await drafts()).length, {
      timeout: DRAFT_BUDGET_MS,
      intervals: [1_000],
      message: 'a versão 2 não foi gravada',
    })
    .toBe(2);
  const v2 = (await drafts())[1];
  expect(v2?.task_input.taskInput.ownerFeedback).toEqual([
    expect.objectContaining({
      ownerInstruction: 'O assunto [citação 1] grita. Escreva calmo, sem urgência.',
      quotes: expect.objectContaining({
        untrusted: expect.objectContaining({ content: { quotes: ['Last chance!!!'] } }),
      }),
    }),
  ]);
  await expect(page.getByTestId(`draft-${FLOW}`)).toContainText('Versão 2');
});

test('aprovar a versão 2 chama o Instrutor: UMA lição vira o cartão "Aprender isto?"', async () => {
  await page.getByTestId(`mark-pasted-${FLOW}`).click();
  await expect(page.getByTestId(`pasted-${FLOW}`)).toContainText('Colado no Klaviyo');

  await expect
    .poll(
      async () => (await lessonCards()).filter((c) => c.status === 'awaiting_approval').length,
      {
        timeout: LESSON_BUDGET_MS,
        intervals: [1_000],
        message: 'o cartão da lição não abriu',
      },
    )
    .toBe(1);
  const [card] = await lessonCards();
  const revision = await withAdminDb(
    async (db) =>
      (
        await db.query<{ agent: string; kind: string; scope: string; produced_by_task: string }>(
          'SELECT agent, kind, scope, produced_by_task FROM agent_revisions WHERE id = $1',
          [card?.revision_id],
        )
      ).rows[0],
  );
  expect(revision).toMatchObject({ agent: 'A9', kind: 'lesson', scope: 'agent' });
  const proposed = await ledgerSince(ledgerBefore, 'lesson.proposed');
  expect(proposed).toHaveLength(1);
  expect(proposed[0]).toMatchObject({ actor: 'agent:A10', subjectId: card?.revision_id });
  // Nada foi aplicado sozinho (INV-011).
  expect(await ledgerSince(ledgerBefore, 'agent.revision.applied')).toHaveLength(0);

  await page.goto(`/decisions/${card?.short_code}`);
  await expect(page.getByTestId('decision-title')).toContainText('Aprender isto?');
  await expect(page.getByTestId('lesson-rule')).toContainText('[citação 1]');
  await expect(page.getByTestId('lesson-changes')).toContainText(
    '.claude/agents/a9-retention-writer.md',
  );
  await expect(page.getByTestId('lesson-test')).toBeVisible();
});

test('"1 Sim" com a passkey: a lição é aplicada e a próxima tarefa do A9 roda com ela', async () => {
  const [card] = await lessonCards();
  const before = (await drafts())[0];

  await page.getByTestId('lesson-approve').click();
  await expect(page.getByTestId('lesson-outcome')).toHaveAttribute('data-outcome', 'applied');

  const applied = await ledgerSince(ledgerBefore, 'agent.revision.applied');
  expect(applied).toHaveLength(1);
  expect(applied[0]).toMatchObject({ actor: 'operator', subjectId: card?.revision_id });
  const stored = await withAdminDb(async (db) => ({
    decision: (
      await db.query(
        'SELECT decision, reason, channel FROM agent_revision_decisions WHERE revision_id = $1',
        [card?.revision_id],
      )
    ).rows[0],
    cases: (
      await db.query('SELECT agent FROM agent_eval_cases WHERE revision_id = $1', [
        card?.revision_id,
      ])
    ).rows,
  }));
  expect(stored).toEqual({
    decision: { decision: 'applied', reason: 'owner', channel: 'jarvis' },
    cases: [{ agent: 'A9' }],
  });

  // A próxima tarefa do A9: o prompt é a base com a camada, e a versão muda.
  await page.goto('/email');
  await page.getByTestId(`request-${FLOW}`).click();
  await expect
    .poll(async () => (await drafts()).length, {
      timeout: DRAFT_BUDGET_MS,
      intervals: [1_000],
      message: 'a versão 3 não foi gravada',
    })
    .toBe(3);
  const v3 = (await drafts())[2];
  expect(v3?.prompt_version).not.toBe(before?.prompt_version);
  expect(v3?.task_input.prompt?.revisions).toEqual([card?.revision_id]);
  // A queixa já foi atendida pela versão 2: a 3 não a leva de novo.
  expect(v3?.task_input.taskInput.ownerFeedback).toEqual([]);
});

test('o cartão decidido é acessível nos dois temas e o console ficou limpo', async () => {
  const [card] = await lessonCards();
  await page.goto(`/decisions/${card?.short_code}`);
  await expect(page.getByTestId('lesson-decided')).toHaveAttribute('data-decision', 'applied');
  await expectAccessible(page, 'Cartão da lição aplicada');
  expect(problems).toEqual([]);
});
