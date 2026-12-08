/**
 * Marco M7, os e-mails do A9, de ponta a ponta (ROADMAP T-720 a T-725; AGENTS-MANUAL §14; G-179): Chromium de verdade com passkey virtual, Jarvis em
 * build de produção, Alfred (API, agendador e AGENTES) e Postgres 17. O A9 roda em modo falso (roteiro, sem modelo, sem custo); não existe credencial
 * nem conector do Klaviyo: o dono COLA o rascunho à mão.
 *
 * O arquivo prova, na ordem:
 *   - a tela E-mail, sem rascunho nenhum, oferece pedir os quatro fluxos;
 *   - o dono pede o fluxo de reconquista pela tela: o processo dos agentes roda o A9 e nasce UM rascunho em `retention_drafts`, sem produto, sem artefato,
 *     sem oferta (nenhuma está ativa), com o evento do A9 no Ledger; a tela o mostra com as três frases e cada e-mail;
 *   - copiar põe o assunto na área de transferência;
 *   - "colei no Klaviyo" grava o registro do dono, uma vez só, e a tela passa a mostrar quando;
 *   - pedir outra versão gera a versão 2, e só ela aparece;
 *   - a campanha (T-729/T-730; ADR-071): o dono escreve o tema, o A9 escreve UM e-mail; "Criar rascunho no Klaviyo" abre o cartão; nada é criado
 *     antes da aprovação; aprovado, o X3 cria no Klaviyo FALSO o template e a campanha em rascunho, com evento e `rollback_ref`, e NADA é enviado;
 *   - a tela é acessível nos dois temas e a primeira carga cabe em 250 KB (INV-023).
 *
 * Regras do registro que este arquivo impõe de ponta a ponta:
 *   INV-001  o A9 não tem ferramenta de escrita em conta nenhuma (e não há conector do Klaviyo);
 *   INV-005  a saída do A9 é o JSON do contrato, validado;
 *   INV-009  o rascunho e o "colei" estão no Ledger;
 *   INV-011  sem oferta ativa, o rascunho não cita desconto nem urgência.
 */
import { expect, test, type BrowserContext, type Page } from '@playwright/test';
import { bootstrapCode } from '../stack/cli';
import { ledgerHead, ledgerSince, withAdminDb } from '../stack/db';
import { COMPOSE } from '../stack/env';
import { startExecutor } from '../stack/executor';
import {
  expectAccessible,
  firstLoadScriptBytes,
  isSandboxedFrameNoise,
  registerNewDevice,
} from './support';

const FIRST_LOAD_BUDGET_BYTES = 250 * 1024;
/** Do clique ao rascunho: a API enfileira, o processo dos agentes consome e o A9 escreve. */
const DRAFT_BUDGET_MS = 90_000;

test.describe.configure({ mode: 'serial' });

let context: BrowserContext;
let page: Page;
const problems: string[] = [];
let ledgerBefore = 0;

const drafts = () =>
  withAdminDb(async (db) => {
    const { rows } = await db.query<{
      id: string;
      flow: string;
      version: number;
      offer_id: string | null;
      content: { owner_note: string[]; emails: { subject: string }[]; channel: string };
      produced_by_task: string;
    }>(
      `SELECT id, flow, version, offer_id, content, produced_by_task FROM retention_drafts WHERE flow = 'winback' ORDER BY version`,
    );
    return rows;
  });

test.beforeAll(async ({ browser }) => {
  context = await browser.newContext({
    reducedMotion: 'reduce',
    permissions: ['clipboard-read', 'clipboard-write'],
  });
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

test('sem rascunho nenhum, a tela E-mail oferece pedir os quatro fluxos', async () => {
  expect(await drafts()).toEqual([]);
  await page.goto('/email');
  for (const flow of [
    'welcome_early_access',
    'abandoned_checkout',
    'post_purchase_review',
    'winback',
  ]) {
    await expect(page.getByTestId(`request-${flow}`)).toHaveText('Pedir rascunho');
  }
});

test('pedir o fluxo de reconquista: o A9 escreve UM rascunho, sem produto, sem artefato e sem oferta', async () => {
  await page.getByTestId('request-winback').click();
  await expect(page.getByTestId('waiting-winback')).toBeVisible();
  await expect
    .poll(async () => (await drafts()).length, {
      timeout: DRAFT_BUDGET_MS,
      intervals: [1_000],
      message: 'o rascunho não foi gravado',
    })
    .toBe(1);

  const [draft] = await drafts();
  expect(draft).toMatchObject({ flow: 'winback', version: 1, offer_id: null });
  expect(draft?.content.channel).toBe('email');
  expect(draft?.content.emails).toHaveLength(2);
  expect(draft?.content.owner_note).toHaveLength(3);

  await withAdminDb(async (db) => {
    const { rows: tasks } = await db.query<{
      product_id: string | null;
      step_id: string | null;
      agent: string;
      status: string;
    }>('SELECT product_id, step_id, agent, status FROM agent_tasks WHERE id = $1', [
      draft?.produced_by_task,
    ]);
    expect(tasks[0]).toEqual({ product_id: null, step_id: null, agent: 'A9', status: 'succeeded' });
    const { rows: artifacts } = await db.query(
      'SELECT 1 FROM artifacts WHERE produced_by_task = $1',
      [draft?.produced_by_task],
    );
    expect(artifacts).toHaveLength(0);
  });

  const created = await ledgerSince(ledgerBefore, 'retention.draft.created');
  expect(created).toHaveLength(1);
  expect(created[0]).toMatchObject({
    actor: 'agent:A9',
    subjectType: 'retention_draft',
    subjectId: draft?.id,
  });

  // A tela se atualiza sozinha (o evento invalida a consulta): as três frases e os e-mails aparecem.
  await expect(page.getByTestId('draft-winback')).toBeVisible();
  await expect(page.getByTestId('note-winback').getByRole('listitem')).toHaveCount(3);
  await expect(page.getByTestId('waiting-winback')).toHaveCount(0);
  await expect(page.getByTestId('draft-winback')).toContainText('sem oferta');
  await expect(page.getByTestId('draft-winback')).toContainText('US, CA, GB, NZ, AU');
});

test('copiar põe o assunto do e-mail na área de transferência', async () => {
  const [draft] = await drafts();
  const subject = draft?.content.emails[0]?.subject ?? '';
  const email = page.getByTestId('draft-winback').getByTestId('email-1');
  await email.locator('summary').click();
  await email.getByRole('button', { name: 'Copiar Assunto' }).click();
  await expect(email.getByText('Copiado').first()).toBeVisible();
  expect(await page.evaluate(() => navigator.clipboard.readText())).toBe(subject);
});

test('"colei no Klaviyo" grava o registro do dono, uma vez só, e a tela mostra quando', async () => {
  await page.getByTestId('mark-pasted-winback').click();
  await expect(page.getByTestId('pasted-winback')).toContainText('Colado no Klaviyo');
  await expect(page.getByTestId('mark-pasted-winback')).toHaveCount(0);

  const pasted = await ledgerSince(ledgerBefore, 'retention.draft.pasted');
  expect(pasted).toHaveLength(1);
  expect(pasted[0]).toMatchObject({ actor: 'operator', subjectType: 'retention_draft' });
  const rows = await withAdminDb(
    async (db) => (await db.query('SELECT 1 FROM retention_draft_pastes')).rows.length,
  );
  expect(rows).toBe(1);
});

test('pedir outra versão gera a versão 2, e só ela aparece (a 1 continua guardada)', async () => {
  await page.getByTestId('request-winback').click();
  await expect
    .poll(async () => (await drafts()).length, {
      timeout: DRAFT_BUDGET_MS,
      intervals: [1_000],
      message: 'a segunda versão não foi gravada',
    })
    .toBe(2);
  expect((await drafts()).map((d) => d.version)).toEqual([1, 2]);
  await expect(page.getByTestId('draft-winback')).toContainText('Versão 2');
  // A versão nova ainda não foi colada: o botão volta.
  await expect(page.getByTestId('mark-pasted-winback')).toBeVisible();
});

const campaign = () =>
  withAdminDb(async (db) => {
    const { rows } = await db.query<{
      id: string;
      brief: string | null;
      content: { emails: unknown[] };
    }>(`SELECT id, brief, content FROM retention_drafts WHERE flow = 'campaign' ORDER BY version`);
    return rows;
  });

const klaviyoProposal = () =>
  withAdminDb(async (db) => {
    const { rows } = await db.query<{ id: string; short_code: number | null; status: string }>(
      `SELECT p.id, a.short_code, p.status
         FROM proposals p LEFT JOIN approvals a ON a.proposal_id = p.id
        WHERE p.action_type = 'retention.klaviyo_draft' ORDER BY p.created_at DESC LIMIT 1`,
    );
    return rows[0] ?? null;
  });

const klaviyoDrafts = () =>
  withAdminDb(async (db) => {
    const { rows } = await db.query<{
      draft_id: string;
      mode: string;
      template_ids: string[];
      campaign_id: string | null;
    }>(`SELECT draft_id, mode, template_ids, campaign_id FROM retention_klaviyo_drafts`);
    return rows;
  });

test('campanha: o dono escreve o tema e o A9 escreve UM e-mail sobre ele', async () => {
  await page.goto('/email');
  // Sem tema, não dá para pedir (o contrato recusa).
  await expect(page.getByTestId('request-campaign')).toHaveText('Pedir campanha');
  await expect(page.getByTestId('request-campaign')).toBeDisabled();
  await page.getByTestId('campaign-brief').fill('Kitchen storage for the holidays');
  await page.getByTestId('request-campaign').click();
  await expect
    .poll(async () => (await campaign()).length, {
      timeout: DRAFT_BUDGET_MS,
      intervals: [1_000],
      message: 'o rascunho da campanha não foi gravado',
    })
    .toBe(1);
  const [draft] = await campaign();
  expect(draft?.brief).toBe('Kitchen storage for the holidays');
  expect(draft?.content.emails).toHaveLength(1);
  await expect(page.getByTestId('draft-campaign')).toBeVisible();
  await expect(page.getByText('Tema: Kitchen storage for the holidays')).toBeVisible();
});

test('"Criar rascunho no Klaviyo" abre o cartão e nada é criado antes da aprovação', async () => {
  test.skip(COMPOSE, 'a pilha Compose não tem a chave falsa do Klaviyo no executor');
  // O executor (com a chave falsa) no ar ANTES do pedido: prova que ele não cria nada sem a aprovação (INV-002).
  await startExecutor();
  await page.getByTestId('klaviyo-request-campaign').click();
  await expect(page.getByTestId('klaviyo-campaign')).toContainText('Cartão aberto', {
    timeout: 30_000,
  });
  await expect
    .poll(async () => (await klaviyoProposal())?.status, {
      timeout: 30_000,
      intervals: [1_000],
      message: 'o cartão do Klaviyo não abriu',
    })
    .toBe('awaiting_approval');
  expect(await klaviyoDrafts()).toEqual([]);
});

test('aprovado, o X3 cria no Klaviyo falso o template e a campanha em RASCUNHO, com evento e rollback, sem enviar', async () => {
  test.skip(COMPOSE, 'a pilha Compose não tem a chave falsa do Klaviyo no executor');
  const head = await ledgerHead();
  const proposal = await klaviyoProposal();
  expect(proposal?.short_code).not.toBeNull();

  await page.goto('/system-control');
  const card = page.locator(`[data-testid="sc-card"][data-code="${proposal!.short_code}"]`);
  await expect(card).toBeVisible({ timeout: 30_000 });
  await card.getByTestId('sc-approve').click(); // arma
  await card.getByTestId('sc-confirm').click(); // confirma (sem dinheiro: sem passkey)

  await expect
    .poll(async () => (await klaviyoDrafts()).length, {
      timeout: DRAFT_BUDGET_MS,
      intervals: [1_000],
      message: 'o rascunho no Klaviyo falso não foi criado',
    })
    .toBe(1);
  const [draft] = await campaign();
  expect(await klaviyoDrafts()).toEqual([
    { draft_id: draft?.id, mode: 'fake', template_ids: ['FAKET1'], campaign_id: 'FAKEC1' },
  ]);

  const drafted = await ledgerSince(head, 'retention.klaviyo.drafted');
  expect(drafted).toHaveLength(1);
  expect(drafted[0]).toMatchObject({ actor: 'executor:X3', subjectType: 'retention_draft' });
  expect((drafted[0]!.payload as { rollbackRef: string }).rollbackRef).toBe(
    'fake:klaviyo:campaign:FAKEC1;template:FAKET1',
  );
  const action = await withAdminDb(async (db) => {
    const { rows } = await db.query<{ status: string; response: Record<string, unknown> }>(
      `SELECT status, response FROM actions WHERE proposal_id = $1`,
      [proposal!.id],
    );
    return rows[0];
  });
  expect(action).toMatchObject({
    status: 'succeeded',
    response: { scheduled: false, sent: false },
  });

  // A tela E-mail mostra o resultado sozinha (o evento invalida a consulta).
  await page.goto('/email');
  await expect(page.getByTestId('klaviyo-campaign')).toContainText('modo falso');
});

test('a tela é acessível nos dois temas, cabe no orçamento de JavaScript e o console ficou limpo', async () => {
  await page.goto('/email');
  await expect(page.getByTestId('draft-winback')).toBeVisible();
  await expectAccessible(page, 'E-mail com um rascunho');
  const bytes = await firstLoadScriptBytes(context, '/email', async (p) => {
    await expect(p.getByTestId('draft-winback')).toBeVisible();
  });
  expect(bytes, `JS da primeira carga: ${bytes} bytes`).toBeLessThanOrEqual(
    FIRST_LOAD_BUDGET_BYTES,
  );
  expect(problems).toEqual([]);
});
