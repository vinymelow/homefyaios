/**
 * Marco M12, os sinais da loja na Retenção de ponta a ponta (ROADMAP T-1211; ADR-055 §6): Chromium de verdade com passkey virtual, Jarvis em build
 * de produção, Alfred (API, agendador, agentes, executor), Postgres de verdade. A fonte de sinais é FALSA (helpdesk/Klaviyo), sem conta real.
 *
 * O arquivo prova, na ordem:
 *   - um sinal falso de dúvida pré-venda entra (evento + `store_signals`), e o agendador escreve UM rascunho de resposta + o cartão
 *     `retention.send_reply`, que aparece no bloco Retention do System Control; NADA foi enviado;
 *   - nada sai sem a aprovação do dono; aprovado o cartão, o executor envia em modo FALSO: `retention.reply.sent` no Ledger (nunca a resposta real).
 *
 * Regras do registro: INV-001 o motor/agendador não tem credencial (nenhuma escrita real); INV-006 reembolso e cancelamento nunca viram ação;
 * INV-009 o sinal, o rascunho e o envio no Ledger; INV-011 nada automático sem o dono.
 */
import { randomUUID } from 'node:crypto';
import { expect, test, type BrowserContext, type Page } from '@playwright/test';
import { bootstrapCode } from '../stack/cli';
import { ledgerHead, ledgerSince, withAdminDb } from '../stack/db';
import { ALFRED_URL, JARVIS_ORIGIN } from '../stack/env';
import { startExecutor } from '../stack/executor';
import { isSandboxedFrameNoise, registerNewDevice } from './support';

test.describe.configure({ mode: 'serial' });

let context: BrowserContext;
let page: Page;
const problems: string[] = [];
const BUDGET_MS = 60_000;

async function setLayout(ctx: BrowserContext): Promise<void> {
  await ctx.addCookies([
    { name: 'jarvis.layout', value: 'voice', domain: 'localhost', path: '/', sameSite: 'Lax' },
  ]);
}

/** A fonte falsa de sinais (helpdesk/Klaviyo): grava o sinal como o webhook da Shopify faria. */
async function fakeSignal(
  ctx: BrowserContext,
  kind: string,
  payload: Record<string, unknown>,
): Promise<void> {
  const session = (await ctx.cookies()).find((c) => c.name === 'hfy_session');
  if (!session) throw new Error('sem sessão para injetar o sinal');
  const response = await fetch(`${ALFRED_URL}/api/test/store-signal`, {
    method: 'POST',
    headers: {
      'content-type': 'application/json',
      cookie: `hfy_session=${session.value}`,
      origin: JARVIS_ORIGIN,
      'x-jarvis': '1',
      'idempotency-key': randomUUID(),
    },
    body: JSON.stringify({ kind, source: 'helpdesk', subjectRef: 'h:fakecustomer', payload }),
  });
  if (response.status !== 201) {
    throw new Error(`o sinal falso falhou: ${response.status} ${await response.text()}`);
  }
}

const replyProposal = () =>
  withAdminDb(async (db) => {
    const { rows } = await db.query<{ id: string; short_code: number; status: string }>(
      `SELECT p.id, a.short_code, p.status
         FROM proposals p LEFT JOIN approvals a ON a.proposal_id = p.id
        WHERE p.action_type = 'retention.send_reply' ORDER BY p.created_at DESC LIMIT 1`,
    );
    return rows[0] ?? null;
  });

const sendsCount = () =>
  withAdminDb(async (db) => {
    const { rows } = await db.query<{ n: string }>(
      `SELECT count(*)::text AS n FROM retention_reply_sends`,
    );
    return Number(rows[0]?.n ?? 0);
  });

test.beforeAll(async ({ browser }) => {
  context = await browser.newContext({ reducedMotion: 'reduce' });
  await setLayout(context);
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
  // O envio (falso) é do executor, que a pilha sobe sob demanda (e2e/stack/executor.ts). Idempotente: se já estiver no ar, não reinicia.
  await startExecutor();
});

test.afterAll(async () => {
  await context.close();
});

test('um sinal falso de dúvida pré-venda vira rascunho + cartão, sem enviar nada', async () => {
  await fakeSignal(context, 'presale_question', {
    question: 'Does this fit a queen size bed?',
  });

  // O agendador escreve o rascunho e abre o cartão de aprovação (origem system; POL-REPLY-001).
  await expect
    .poll(async () => (await replyProposal())?.status, {
      timeout: BUDGET_MS,
      intervals: [1_000],
      message: 'o cartão da resposta não abriu',
    })
    .toBe('awaiting_approval');

  // Nada foi enviado (nada sai sem o dono).
  expect(await sendsCount()).toBe(0);

  // No System Control, o bloco Retention mostra o cartão e o contador.
  await page.goto('/system-control');
  const ret = page.locator('[data-testid="sc-department"][data-department="retention"]');
  const card = ret
    .locator('[data-testid="sc-card"]')
    .filter({ hasText: 'Responder à dúvida pré-venda' });
  await expect(card).toBeVisible({ timeout: 30_000 });
  await expect(card.getByTestId('sc-reply')).toContainText('Dúvida');
  await expect(ret.locator('[data-testid="sc-number"][data-key="open_replies"]')).toContainText(
    '1',
  );
  await expect(
    ret.locator('[data-testid="sc-number"][data-key="revenue_by_flow"]'),
  ).toHaveAttribute('data-empty', 'true');
});

test('aprovar o cartão: o executor envia em modo falso e o Ledger registra retention.reply.sent', async () => {
  const head = await ledgerHead();
  const proposal = await replyProposal();
  expect(proposal).not.toBeNull();

  await page.goto('/system-control');
  const card = page.locator(`[data-testid="sc-card"][data-code="${proposal!.short_code}"]`);
  await expect(card).toBeVisible({ timeout: 30_000 });
  await card.getByTestId('sc-approve').click(); // arma
  await card.getByTestId('sc-confirm').click(); // confirma (sem dinheiro: sem passkey)

  await expect
    .poll(() => sendsCount(), {
      timeout: BUDGET_MS,
      intervals: [1_000],
      message: 'o envio falso não aconteceu',
    })
    .toBe(1);

  const sent = await ledgerSince(head, 'retention.reply.sent');
  expect(sent).toHaveLength(1);
  expect(String((sent[0]!.payload as { rollbackRef: string }).rollbackRef)).toMatch(
    /^fake:helpdesk:reply:/,
  );
  // Nenhuma ação falhou e o console ficou limpo.
  expect(problems).toEqual([]);
});
