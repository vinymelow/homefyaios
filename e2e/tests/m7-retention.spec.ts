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
