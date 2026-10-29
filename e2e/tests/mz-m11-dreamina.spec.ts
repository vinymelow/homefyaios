/**
 * Marco M11, a Dreamina de ponta a ponta (ROADMAP T-1110 a T-1112; ADR-050): Chromium de verdade com passkey virtual, Jarvis em build de
 * produção, Alfred (API, agendador, agentes e EXECUTOR) e Postgres. A Dreamina é a CLI FALSA (`main.fake-dreamina`), rodada pelo executor como
 * se fosse o binário: nenhuma conta de verdade, nenhum crédito de verdade (INV-013).
 *
 * O nome começa por `mz-` para este arquivo rodar DEPOIS dos marcos: ele usa um produto que já tem a página no ar e uma rodada terminada.
 *
 * O arquivo prova, na ordem:
 *   - Conexões → Dreamina → Conectar (passkey): a tela mostra o código e o link oficial; o "dono" autoriza; a ficha mostra a conta, os créditos e
 *     quando vencem; conectar não gerou nada; o Ledger tem `credential.connected` sem código nem token;
 *   - Testar conexão (só leitura) e Trocar conta (sai, código novo, outra conta);
 *   - uma rodada de criativos pela Dreamina: cada vídeo é ORÇADO, conferido com o máximo aprovado, confirmado com esse teto em créditos e rodado
 *     com o `submitId` estável, uma vez só; o custo no livro é o orçamento × o preço do crédito (INV-010);
 *   - Desconectar: a ficha volta a "não conectada" e o Ledger conta a saída;
 *   - a tela é acessível e o console ficou limpo.
 *
 * Regras do registro que este arquivo impõe de ponta a ponta:
 *   INV-001  a sessão e a CLI só no executor; a API só grava o pedido;   INV-002  cada vídeo reavaliado na hora;
 *   INV-003  um envio por vídeo, pelo mesmo id;   INV-008  nenhum código ou token no Ledger, nas respostas ou no diário da CLI;
 *   INV-009  conectar, testar, trocar e sair no Ledger;   INV-010  custo em micro-dólares inteiros;   INV-011  sem teto, sem vídeo.
 */
import { existsSync, mkdirSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import { randomUUID } from 'node:crypto';
import { CreativesSummaryResponse } from '@homefy/contracts';
import { expect, test, type BrowserContext, type Page } from '@playwright/test';
import { bootstrapCode } from '../stack/cli';
import { latestRun, ledgerHead, ledgerSince, withAdminDb } from '../stack/db';
import { COMPOSE, JARVIS_ORIGIN } from '../stack/env';
import { DREAMINA_HOME, startExecutor, stopExecutor } from '../stack/executor';
import { expectAccessible, isSandboxedFrameNoise, registerNewDevice } from './support';

/** Do pedido ao cartão da rodada (o Diretor escreve, o Auditor confere). */
const PIPELINE_BUDGET_MS = 240_000;
/** Da rodada aprovada aos vídeos prontos: um envio por vez, a CLI falsa responde em instantes. */
const PRODUCTION_BUDGET_MS = 420_000;
/** O preço por crédito do arquivo (knowledge/ops/video-providers.yaml), em micro-dólares. */
const USD_MICROS_PER_CREDIT = 2_500;
/** Os tetos do dono para a rodada da Dreamina (um vídeo de 10 s no Seedance 2.5 a 720p ≈ US$ 4,63). */
const CAPS = {
  'ai.video_max_cents': 1_000,
  'ai.daily_cap_cents': 100_000,
  'ai.cost_per_product_cap_micros': 500_000_000,
} as const;

test.describe.configure({ mode: 'serial' });

let context: BrowserContext;
let page: Page;
const problems: string[] = [];
let ledgerBefore = 0;

const sameApi = (): { headers: Record<string, string> } => ({
  headers: { origin: JARVIS_ORIGIN, 'x-jarvis': '1', 'idempotency-key': randomUUID() },
});

/** As telas para o relatório do agente de código (só quando a pasta é pedida; nunca no CI). */
async function shot(name: string): Promise<void> {
  const dir = process.env.E2E_SCREENSHOTS_DIR;
  if (!dir) return;
  mkdirSync(dir, { recursive: true });
  await page.getByTestId('dreamina-card').screenshot({ path: join(dir, name) });
}

const journalFile = join(DREAMINA_HOME, 'state', 'fake-dreamina-calls.jsonl');
/** O que "a Dreamina" recebeu (só na pilha nativa: na de imagens o diário mora no volume do executor). */
const journal = (): { command: string; args: string[] }[] =>
  existsSync(journalFile)
    ? readFileSync(journalFile, 'utf8')
        .split('\n')
        .filter((l) => l.trim() !== '')
        .map((l) => JSON.parse(l) as { command: string; args: string[] })
    : [];
const arg = (args: string[], flag: string): string | undefined => args[args.indexOf(flag) + 1];

test.beforeAll(async ({ browser }) => {
  await startExecutor();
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
  await stopExecutor();
  await context.close();
});

test('Conectar: o código e o link oficial aparecem; o dono autoriza; a ficha mostra conta, créditos e vencimento; nada é gerado', async () => {
  await page.goto('/conexoes');
  const card = page.getByTestId('dreamina-card');
  await expect(card.getByTestId('dreamina-status')).toHaveText('não conectada');
  await expect(card).toContainText('Conectar não gera vídeo nem gasta crédito.');
  await card.getByTestId('dreamina-connect').click(); // pede a passkey recente (o autenticador virtual a dá)

  const code = card.getByTestId('dreamina-code');
  await expect(code).toHaveText(/^[A-Z0-9]{4}-[A-Z0-9]{4}$/, { timeout: 30_000 });
  const shown = (await code.textContent()) ?? '';
  await expect(card.getByTestId('dreamina-link')).toHaveAttribute(
    'href',
    /^https:\/\/dreamina\.capcut\.com\//,
  );
  await expect(card.getByTestId('dreamina-status')).toHaveText('esperando você autorizar');
  await shot('1-dreamina-codigo.png');

  await expect(card.getByTestId('dreamina-status')).toHaveText('conectada', { timeout: 30_000 });
  await expect(card.getByTestId('dreamina-account-name')).toHaveText('Conta de teste 1');
  await expect(card.getByTestId('dreamina-credits')).toHaveText('100.000');
  await expect(card.getByTestId('dreamina-expiry')).toHaveText('27/12/2026');
  await expect(card.getByTestId('dreamina-code')).toHaveCount(0);
  await shot('2-dreamina-conectada.png');

  // O Ledger: conectado PELO EXECUTOR, sem código nem token (INV-008).
  const connected = await ledgerSince(ledgerBefore, 'credential.connected');
  expect(connected).toHaveLength(1);
  expect(connected[0]).toMatchObject({
    actor: 'executor:X5',
    subjectType: 'credential',
    subjectId: 'dreamina',
  });
  expect(JSON.stringify(await ledgerSince(ledgerBefore))).not.toContain(shown);
  // A API gravou só o pedido do dono; o executor, o resto.
  const rows = await withAdminDb(
    async (db) =>
      (
        await db.query<{ action: string; status: string; user_code: string | null }>(
          'SELECT action, status, user_code FROM dreamina_requests ORDER BY requested_at',
        )
      ).rows,
  );
  expect(rows).toEqual([{ action: 'login', status: 'connected', user_code: null }]);
  // Conectar não gerou nada (nenhum canvas, nó, envio ou foto).
  if (!COMPOSE) {
    expect(
      journal()
        .map((c) => c.command)
        .filter((c) => /^(canvas|node|resource) /.test(c)),
    ).toEqual([]);
  }
});

test('Testar conexão (só leitura) e Trocar conta (sai, código novo, outra conta)', async () => {
  const head = await ledgerHead();
  const card = page.getByTestId('dreamina-card');
  await card.getByTestId('dreamina-test').click();
  await expect(card.getByTestId('dreamina-message')).toContainText('Conectada: Conta de teste 1', {
    timeout: 30_000,
  });
  await expect(card.getByTestId('dreamina-last-test')).toContainText('deu certo');

  await card.getByTestId('dreamina-switch').click();
  await expect(card.getByTestId('dreamina-code')).toBeVisible({ timeout: 30_000 });
  await expect(card.getByTestId('dreamina-account-name')).toHaveText('Conta de teste 2', {
    timeout: 30_000,
  });
  const revoked = await ledgerSince(head, 'credential.revoked');
  expect(revoked.map((e) => (e.payload as { reason?: string }).reason)).toEqual(['switch']);
  expect((await ledgerSince(head, 'credential.tested')).map((e) => e.actor)).toEqual([
    'executor:X5',
  ]);
  expect(await ledgerSince(head, 'credential.connected')).toHaveLength(1);
});

test('uma rodada pela Dreamina: cada vídeo é orçado, confirmado com o teto aprovado e rodado uma vez, pelo mesmo id; custo = orçamento × preço do crédito', async () => {
  test.setTimeout(PIPELINE_BUDGET_MS + PRODUCTION_BUDGET_MS + 60_000);
  const head = await ledgerHead();

  // Os tetos do dono para vídeos da Dreamina (com a passkey recente, como na tela de tetos).
  for (const [key, value] of Object.entries(CAPS)) {
    const response = await page.request.put(`/api/limits/${encodeURIComponent(key)}`, {
      ...sameApi(),
      data: { value },
    });
    expect(response.status(), await response.text()).toBe(200);
  }

  // A licença da Dreamina está confirmada só na cópia dos recursos do teste (P3); o diálogo a oferece.
  const options = (await (await page.request.get('/api/creatives/options')).json()) as {
    providers: { id: string; commercialUseOk: boolean; pricePerSecondUsdMicros: number }[];
  };
  expect(options.providers.find((p) => p.id === 'dreamina')).toMatchObject({
    commercialUseOk: true,
    pricePerSecondUsdMicros: 185 * USD_MICROS_PER_CREDIT,
  });

  // Um produto com a página no ar e nenhuma rodada andando, que já tem o que o Diretor lê (o envio, a nota do Analista e a cópia auditada).
  // Quem decide se está pronto é a própria API: o primeiro candidato que ela aceita é o da rodada.
  const summary = CreativesSummaryResponse.parse(
    await (await page.request.get('/api/creatives/summary')).json(),
  );
  const refusals: string[] = [];
  let accepted: string | null = null;
  for (const candidate of summary.products.filter((p) => p.canRequest)) {
    const response = await page.request.post(`/api/products/${candidate.productId}/creatives`, {
      ...sameApi(),
      data: { providers: ['dreamina'], note: 'e2e da Dreamina' },
    });
    if (response.status() === 202) {
      accepted = candidate.productId;
      break;
    }
    const body = (await response.json()) as { code?: string };
    expect(['creatives.not_ready', 'creatives.no_intake'], JSON.stringify(body)).toContain(
      body.code,
    );
    refusals.push(`${candidate.productId}: ${body.code}`);
  }
  expect(accepted, `nenhum produto pronto para uma rodada (${refusals.join('; ')})`).not.toBeNull();
  const productId = accepted as string;

  // A rodada (ADR-055 §1, T-1209): dentro dos tetos a política LIBERA sozinha (status `allowed`, sem cartão) e a produção começa.
  // A rodada DA DREAMINA (o produto pode ter uma rodada antiga de outro provedor): a política a LIBERA sozinha (status `allowed`, sem cartão).
  const dreaminaRound = (): Promise<{ status: string } | undefined> =>
    withAdminDb(
      async (db) =>
        (
          await db.query<{ status: string }>(
            `SELECT status FROM proposals
              WHERE run_id = (SELECT id FROM workflow_runs WHERE subject_id = $1 ORDER BY started_at DESC LIMIT 1)
                AND action_type = 'creatives.approve_round' AND payload -> 'providers' = '["dreamina"]'::jsonb
              ORDER BY created_at DESC LIMIT 1`,
            [productId],
          )
        ).rows[0],
    );
  await expect
    .poll(
      async () => {
        const run = await latestRun(productId);
        if (run?.state === 'blocked' || run?.state === 'failed') {
          throw new Error(`a rodada parou (${run.state}, ${run.blockReason}): ${run.blockMessage}`);
        }
        return (await dreaminaRound())?.status ?? null;
      },
      {
        timeout: PIPELINE_BUDGET_MS,
        intervals: [1_000],
        message: 'a rodada da Dreamina não foi liberada',
      },
    )
    .toBe('allowed');
  // A liberação automática não abre cartão: a rodada da Dreamina não tem linha em `approvals`.
  const roundCards = await withAdminDb(
    async (db) =>
      (
        await db.query<{ n: string }>(
          `SELECT count(*)::text AS n FROM approvals a JOIN proposals p ON p.id = a.proposal_id
            WHERE p.action_type = 'creatives.approve_round' AND p.payload -> 'providers' = '["dreamina"]'::jsonb
              AND p.run_id = (SELECT id FROM workflow_runs WHERE subject_id = $1 ORDER BY started_at DESC LIMIT 1)`,
          [productId],
        )
      ).rows[0]?.n,
  );
  expect(roundCards).toBe('0');

  // Os vídeos: cada um pedido UMA vez à Dreamina e guardado.
  interface Row {
    id: string;
    status: string;
    client_ref: string;
    estimate: string;
    cost: string | null;
    meta: { quotedCredits?: number; usdMicrosPerCredit?: number; submitId?: string } | null;
  }
  const rows = (): Promise<Row[]> =>
    withAdminDb(
      async (db) =>
        (
          await db.query<Row>(
            `SELECT c.id, c.status, c.client_ref, c.estimate_usd_micros::text AS estimate, c.cost_usd_micros::text AS cost,
                    c.provider_meta AS meta
               FROM creatives c JOIN workflow_runs r ON r.id = c.run_id
              WHERE c.product_id = $1 AND c.provider = 'dreamina'`,
            [productId],
          )
        ).rows,
    );
  await expect
    .poll(
      async () => {
        const all = await rows();
        const stuck = all.filter((r) => ['failed', 'denied', 'cancelled'].includes(r.status));
        if (stuck.length > 0)
          throw new Error(
            `vídeos da Dreamina terminaram sem gerar: ${JSON.stringify(stuck.map((r) => r.status))}`,
          );
        return (
          all.length > 0 &&
          all.every((r) => !['planned', 'requested', 'generating'].includes(r.status))
        );
      },
      {
        timeout: PRODUCTION_BUDGET_MS,
        intervals: [2_000],
        message: 'os vídeos da Dreamina não ficaram prontos',
      },
    )
    .toBe(true);
  const videos = await rows();
  expect(videos.length).toBeGreaterThan(0);
  for (const video of videos) {
    const credits = video.meta?.quotedCredits as number;
    expect(credits, video.id).toBeGreaterThan(0);
    // O custo é o orçamento × o preço do crédito do dono, inteiro, e nunca passa do aprovado (INV-010, INV-002).
    expect(Number(video.cost), video.id).toBe(credits * USD_MICROS_PER_CREDIT);
    expect(Number(video.cost), video.id).toBeLessThanOrEqual(Number(video.estimate));
  }
  const ledgerCosts = await withAdminDb(
    async (db) =>
      (
        await db.query<{ ref_id: string; cost: string }>(
          `SELECT ref_id, cost_usd_micros::text AS cost FROM cost_ledger WHERE provider = 'dreamina' AND product_id = $1`,
          [productId],
        )
      ).rows,
  );
  expect(ledgerCosts).toHaveLength(videos.length);
  expect(await ledgerSince(head, 'creative.ready')).toHaveLength(videos.length);

  // O que "a Dreamina" recebeu (pilha nativa): por vídeo, orçar → confirmar com o teto → rodar UMA vez com o submitId estável; o token nunca
  // aparece no diário (INV-008).
  if (!COMPOSE) {
    const calls = journal();
    const runs = calls.filter((c) => c.command === 'node run');
    expect(runs).toHaveLength(videos.length);
    expect(new Set(runs.map((c) => arg(c.args, '--submit-id'))).size).toBe(videos.length);
    for (const c of runs) expect(arg(c.args, '--credit-token')).toBe('***');
    const confirms = calls.filter((c) => c.command === 'node confirm');
    expect(confirms).toHaveLength(videos.length);
    for (const video of videos) {
      const ceiling = Math.floor(Number(video.estimate) / USD_MICROS_PER_CREDIT);
      expect(confirms.map((c) => Number(arg(c.args, '--credit-ceiling')))).toContain(ceiling);
      expect(ceiling).toBeGreaterThanOrEqual(video.meta?.quotedCredits as number);
    }
    const order = calls
      .map((c) => c.command)
      .filter((c) => ['node quote', 'node confirm', 'node run'].includes(c));
    expect(order.slice(0, 3)).toEqual(['node quote', 'node confirm', 'node run']);
    expect(readFileSync(journalFile, 'utf8')).not.toMatch(/fake-token-/);
  }
});

test('Desconectar: a ficha volta a "não conectada" e o Ledger conta a saída', async () => {
  const head = await ledgerHead();
  await page.goto('/conexoes');
  const card = page.getByTestId('dreamina-card');
  await expect(card.getByTestId('dreamina-status')).toHaveText('conectada');
  await card.getByTestId('dreamina-logout').click();
  await card.getByTestId('dreamina-logout-yes').click();
  await expect(card.getByTestId('dreamina-status')).toHaveText('não conectada', {
    timeout: 30_000,
  });
  await expect(card.getByTestId('dreamina-connect')).toBeVisible();
  const revoked = await ledgerSince(head, 'credential.revoked');
  expect(revoked.map((e) => (e.payload as { reason?: string }).reason)).toEqual(['logout']);
});

test('a tela Conexões com a Dreamina é acessível e o console ficou limpo', async () => {
  await page.goto('/conexoes');
  await expect(page.getByTestId('dreamina-card')).toBeVisible();
  await expectAccessible(page, '/conexoes (com a ficha da Dreamina)');
  expect(problems).toEqual([]);
});
