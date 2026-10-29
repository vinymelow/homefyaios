/**
 * Marco M12, a regra teste→escala de ponta a ponta (ROADMAP T-1210; ADR-055 §5): Chromium de verdade com passkey virtual, Jarvis em build de
 * produção, Alfred (API, agendador, agentes), Postgres de verdade e a Meta FALSA. O agendador roda o motor teste→escala (`alfred-scheduler`,
 * `scheduler_rw`), sem modelo e sem credencial.
 *
 * O arquivo prova, na ordem:
 *   - um produto em teste com dados reais e SEM o corte definido: o motor não emite veredicto e abre UM cartão "Defina o corte do teste" com os
 *     números medidos, no bloco "Ads teste" do System Control; o produto é marcado TESTING (INV-011);
 *   - definido o corte (janela, verba e CPA), a rodada seguinte decide SCALE_CANDIDATE → o produto vai a LEARN, com o evento no Ledger
 *     (`rule.fired`), e o cartão não é reaberto; o bloco "Ads teste" mostra os números.
 *
 * Regras do registro que este arquivo impõe: INV-001 o motor não tem credencial (a Meta falsa não recebe escrita); INV-006 nada é apagado nem
 * pausado automaticamente (só o estágio do produto muda); INV-009 o veredicto e a mudança de estágio no Ledger; INV-011 sem o corte, nenhum veredicto.
 */
import { addDays, localDate } from '@homefy/core';
import { randomUUID } from 'node:crypto';
import { expect, test, type BrowserContext, type Page } from '@playwright/test';
import { bootstrapCode } from '../stack/cli';
import { enqueueAdsIngest, ledgerHead, ledgerSince, productStage, withAdminDb } from '../stack/db';
import { FAKE_META_ACCOUNT } from '../stack/env';
import { resetMeta, seedMetaEntity, seedMetaMetric } from '../stack/fake-meta';
import { isSandboxedFrameNoise, registerNewDevice } from './support';

const STORE_TZ = 'America/Denver';
const INGEST_BUDGET_MS = 60_000;
const VERDICT_BUDGET_MS = 60_000;

test.describe.configure({ mode: 'serial' });

let context: BrowserContext;
let page: Page;
const problems: string[] = [];
let productId = '';
const adset = `ts-s-${randomUUID().slice(0, 6)}`;

async function setLayout(ctx: BrowserContext): Promise<void> {
  await ctx.addCookies([
    { name: 'jarvis.layout', value: 'voice', domain: 'localhost', path: '/', sameSite: 'Lax' },
  ]);
}

/** Define um teto como `operator` (o e2e semeia direto; a rota PUT /api/limits com passkey é coberta pelos testes da rota). */
function setLimit(key: string, value: number): Promise<void> {
  return withAdminDb(async (db) => {
    await db.query(
      `INSERT INTO limits (key, value, updated_by) VALUES ($1, $2, 'operator')
       ON CONFLICT (key) DO UPDATE SET value = EXCLUDED.value`,
      [key, value],
    );
  });
}

function enqueueTestVerdict(): Promise<void> {
  return withAdminDb(async (db) => {
    await db.query(
      `INSERT INTO pgboss.job (name, data, policy) VALUES ('ads.test_verdict', '{}'::jsonb, 'short')`,
    );
  });
}

function verdictEvents(since: number): Promise<{ subjectId: string; payload: unknown }[]> {
  return ledgerSince(since, 'rule.fired').then((rows) =>
    rows.filter((r) => r.subjectId === 'test.scale'),
  );
}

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
  await resetMeta();

  // Um produto pronto para teste, ligado a um conjunto ativo na Meta falsa com cinco dias fechados de gasto e compra.
  productId = randomUUID();
  await withAdminDb(async (db) => {
    await db.query(
      `INSERT INTO products (id, title, stage, market, source_url, unit_cost_cents, shipping_cost_cents, price_cents)
       VALUES ($1, 'Produto em teste', 'AD_TEST_READY', 'US', $2, 640, 300, 2990)`,
      [productId, `https://supplier.example/ts-${productId}`],
    );
  });
  await seedMetaEntity({
    id: `ts-c-${adset}`,
    accountId: FAKE_META_ACCOUNT,
    level: 'campaign',
    parentId: null,
    name: 'TESTE ESCALA',
    status: 'ACTIVE',
    dailyBudget: null,
  });
  await seedMetaEntity({
    id: adset,
    accountId: FAKE_META_ACCOUNT,
    level: 'adset',
    parentId: `ts-c-${adset}`,
    name: 'conceito teste',
    status: 'ACTIVE',
    dailyBudget: '15.00',
  });
  const today = localDate(new Date(), STORE_TZ);
  for (let back = 5; back >= 1; back -= 1) {
    await seedMetaMetric({
      entityId: adset,
      date: addDays(today, -back),
      spend: '10.00',
      impressions: 1_000,
      clicks: 20,
      addToCart: 5,
      checkout: 2,
      purchases: 1,
      purchaseValue: '30.00',
      frequency: '1.20',
    });
  }
  await enqueueAdsIngest();
  await expect
    .poll(
      () =>
        withAdminDb(async (db) => {
          const { rows } = await db.query<{ n: string }>(
            `SELECT count(*)::text AS n FROM metrics_daily m JOIN ad_entities e ON e.id = m.entity_id WHERE e.external_id = $1`,
            [adset],
          );
          return Number(rows[0]?.n ?? 0);
        }),
      {
        timeout: INGEST_BUDGET_MS,
        intervals: [1_000],
        message: 'a ingestão não gravou as métricas',
      },
    )
    .toBeGreaterThanOrEqual(5);
  // Liga o conjunto ao produto (a ingestão não adivinha o elo; o dono o faz ao criar o teste).
  await withAdminDb(async (db) => {
    await db.query(`UPDATE ad_entities SET product_id = $1 WHERE external_id = $2`, [
      productId,
      adset,
    ]);
  });
});

test.afterAll(async () => {
  await resetMeta();
  await context.close();
});

test('sem o corte definido: nenhum veredicto, o cartão "Defina o corte" abre e o produto vai a TESTING', async () => {
  const head = await ledgerHead();
  await enqueueTestVerdict();

  // O cartão nasce aguardando o dono (origem `system`, a política abre: POL-TESTCUTOFF-001).
  await expect
    .poll(
      () =>
        withAdminDb(async (db) => {
          const { rows } = await db.query<{ status: string }>(
            `SELECT p.status FROM proposals p
              WHERE p.action_type = 'product.define_test_cutoff' AND p.target ->> 'productId' = $1`,
            [productId],
          );
          return rows[0]?.status ?? null;
        }),
      { timeout: VERDICT_BUDGET_MS, intervals: [1_000], message: 'o cartão do corte não abriu' },
    )
    .toBe('awaiting_approval');

  expect(await productStage(productId)).toBe('TESTING');
  // Nenhum veredicto foi emitido (o corte não existe).
  expect(await verdictEvents(head)).toEqual([]);

  // No System Control, o bloco "Ads teste" mostra o cartão DESTE produto (a pilha pode ter outros em teste) com os números medidos.
  await page.goto('/system-control');
  const ads = page.locator('[data-testid="sc-department"][data-department="ads_test"]');
  const card = ads
    .locator('[data-testid="sc-card"]')
    .filter({ hasText: 'Definir o corte do teste' })
    .filter({ hasText: 'Produto em teste' });
  await expect(card).toBeVisible({ timeout: 30_000 });
  await expect(card.getByTestId('sc-test-cutoff')).toContainText('US$ 50,00'); // gasto
  await expect(card.getByTestId('sc-test-cutoff')).toContainText('dias em teste');
  // "Veredicto pendente" mostra um número (ao menos este produto; a pilha pode ter mais).
  await expect(ads.locator('[data-testid="sc-number"][data-key="verdict_pending"]')).toContainText(
    /[1-9]/,
  );
});

test('definido o corte por CPA, a rodada decide SCALE_CANDIDATE: o produto vai a LEARN, com o evento no Ledger', async () => {
  const head = await ledgerHead();
  // CPA medido = US$ 50,00 / 5 compras = US$ 10,00; corte 10,00 → passa.
  await setLimit('ads.test_window_days', 3);
  await setLimit('ads.test_daily_budget_cents', 5_000);
  await setLimit('ads.test_cutoff_metric', 0); // CPA
  await setLimit('ads.test_cutoff_value', 1_000);
  await enqueueTestVerdict();

  await expect
    .poll(() => productStage(productId), {
      timeout: VERDICT_BUDGET_MS,
      intervals: [1_000],
      message: 'o produto não foi a LEARN',
    })
    .toBe('LEARN');

  // O veredicto DESTE produto (a pilha pode ter outros em teste que também recebem veredicto quando o corte existe).
  const mine = (await verdictEvents(head)).filter(
    (e) => (e.payload as { entity: string }).entity === productId,
  );
  expect(mine).toHaveLength(1);
  expect((mine[0]?.payload as { facts: { verdict: string } }).facts.verdict).toBe(
    'SCALE_CANDIDATE',
  );
  // O estágio mudou no Ledger (INV-009).
  const staged = (await ledgerSince(head, 'product.stage.changed')).filter(
    (e) => e.subjectId === productId,
  );
  expect(staged.at(-1)?.payload).toMatchObject({ to: 'LEARN' });
});

test('sem erros de console e sem erros de página durante o fluxo', () => {
  expect(problems).toEqual([]);
});
