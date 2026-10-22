/**
 * Semente comum dos testes do plano de anúncios (M6; ADR-047): a economia e os tetos do dono, a conta de anúncios e um produto em
 * AD_TEST_READY com criativos aprovados. Quem semeia é o administrador do banco; nada aqui toca a Meta.
 */
import { AdTestPlan, type AdPlanRound } from '@homefy/contracts/agents';
import { uuidv7 } from '@homefy/core';
import { emit } from '../../src/ledger/emit';
import { loadEvent } from '../../src/ledger/event-job';
import { INTAKE, agentJobs, runAgent, seedProduct, submit, type Rig } from '../orchestrator/rig';
import { seedApprovedCreative } from './bench';

export const AD_ACCOUNT = 'act_1000000000001';

export const ECONOMICS = {
  'ads.economics.payment_fee_bps': 290,
  'ads.economics.payment_fee_fixed_cents': 30,
  'ads.economics.returns_allowance_bps': 300,
  'ads.economics.taxes_bps': 0,
};
export const CAPS = {
  'ads.target_cpa_ratio_bps': 7000,
  'ads.max_test_budget_per_concept_cents': 5000,
  'ads.test_window_days': 3,
  'ads.min_daily_budget_per_adset_cents': 1000,
  'ads.daily_spend_cap_cents': 4000,
  'ads.test_budget_breakeven_multiple': 3,
};

export async function setAdLimits(
  rig: Pick<Rig, 'admin'>,
  limits: Record<string, number>,
): Promise<void> {
  for (const [key, value] of Object.entries(limits)) {
    await rig.admin.query(
      `INSERT INTO limits (key, value, updated_by) VALUES ($1, $2, 'operator') ON CONFLICT (key) DO UPDATE SET value = EXCLUDED.value`,
      [key, value],
    );
  }
}

export async function clearAdLimits(rig: Pick<Rig, 'admin'>): Promise<void> {
  await rig.admin.query(`DELETE FROM limits WHERE key LIKE 'ads.%'`);
}

/** Uma conta de anúncios em dólar, ativa e ingerível (a única que o motor aceita). */
export async function seedAdAccount(rig: Pick<Rig, 'admin'>): Promise<void> {
  await rig.admin.query(
    `INSERT INTO ad_accounts (id, platform, external_id, name, currency, time_zone, state, spend_cap_cents, ingestible)
     VALUES ($1, 'meta', $2, 'Conta de teste', 'USD', 'America/Denver', 'active', NULL, true)
     ON CONFLICT (platform, external_id) DO UPDATE SET ingestible = true, state = 'active'`,
    [uuidv7(), AD_ACCOUNT],
  );
}

/** Um produto em AD_TEST_READY com envio, margem (preço 29,90; custo 6,40; frete 3,00) e, se pedido, dois criativos aprovados (c1 e c2). */
export async function readyForAds(
  rig: Rig,
  options: { creatives?: boolean } = {},
): Promise<{ productId: string }> {
  const productId = await seedProduct(rig, 'Escorredor de silicone');
  await rig.admin.query(
    `UPDATE products SET stage = 'AD_TEST_READY', price_cents = 2990, unit_cost_cents = 640, shipping_cost_cents = 300 WHERE id = $1`,
    [productId],
  );
  await submit(rig, productId, INTAKE);
  const briefId = uuidv7();
  await rig.admin.query(
    `INSERT INTO artifacts (id, product_id, kind, version, status, content, content_hash)
     VALUES ($1, $2, 'copy', 1, 'audited', '{}'::jsonb, $3)`,
    [briefId, productId, 'b'.repeat(64)],
  );
  if (options.creatives !== false) {
    for (const conceptId of ['c1', 'c2']) {
      await seedApprovedCreative(rig.admin, {
        productId,
        briefArtifactId: briefId,
        conceptId,
        hookId: 'h1',
      });
    }
  }
  return { productId };
}

/** O pedido do dono (`ads.plan.requested`) como a rota o grava, e o início da execução pelo orquestrador. */
export async function requestAdsPlan(rig: Rig, productId: string, note: string | null = null) {
  const sent = await emit(rig.api, {
    type: 'ads.plan.requested',
    subject: { type: 'product', id: productId },
    actor: 'operator',
    payload: { source: 'owner', note },
  });
  return rig.orchestrator.startFromEvent(await loadEvent(rig.pool, sent.id));
}

/** Força o estado de uma proposta (o executor e o dono fazem isso no sistema vivo; o gatilho de transição fica desligado só nesta transação). */
export async function forceProposalStatus(
  rig: Rig,
  runId: string,
  status: 'executed' | 'rejected',
): Promise<void> {
  const client = await rig.admin.connect();
  try {
    await client.query('BEGIN');
    await client.query(`SET LOCAL session_replication_role = 'replica'`);
    await client.query(`UPDATE proposals SET status = $2 WHERE run_id = $1`, [runId, status]);
    await client.query('COMMIT');
  } finally {
    client.release();
  }
}

/** Os criativos aprovados do produto, no formato que o plano usa. */
export async function approvedCreatives(
  rig: Rig,
  productId: string,
): Promise<{ id: string; conceptId: string }[]> {
  const { rows } = await rig.admin.query<{ id: string; concept_id: string }>(
    `SELECT id, concept_id FROM creatives WHERE product_id = $1 ORDER BY concept_id`,
    [productId],
  );
  return rows.map((r) => ({ id: r.id, conceptId: r.concept_id }));
}

/** O envelope que o orquestrador entregou ao A7 no job. */
export async function envelopeOfJob(rig: Rig, productId: string): Promise<AdPlanRound> {
  const found = (await agentJobs(rig)).find((j) => j.data.productId === productId);
  return (found!.data as { adPlan: AdPlanRound }).adPlan;
}

/** O plano que o A7 escreveria dentro do envelope (a mesma conta do E2: equilíbrio 1843, alvo 1290, 1600 por conjunto). */
export function planFor(
  round: AdPlanRound,
  creatives: readonly { id: string; conceptId: string }[],
  overrides: { verdict?: string; dailyBudgetCents?: number } = {},
): unknown {
  const e = round.envelope;
  const daily = overrides.dailyBudgetCents ?? e.dailyPerConceptCents;
  return AdTestPlan.parse({
    envelope: {
      breakeven_cpa_cents: e.breakevenCpaCents,
      breakeven_roas_milli: e.breakevenRoasMilli,
      target_cpa_cents: e.targetCpaCents,
      max_test_budget_per_concept_cents: e.maxTestBudgetPerConceptCents,
      daily_account_cap_cents: e.dailyAccountCapCents,
      cpm_multiplier_milli: e.cpmMultiplierMilli,
      source: 'E2 + limits',
    },
    campaign_structure: {
      testing: { name: 'TEST', objective: 'OUTCOME_SALES', budget_mode: 'ABO', status: 'PAUSED' },
      scaling: { name: 'SCALE', objective: 'OUTCOME_SALES', budget_mode: 'CBO', status: 'PAUSED' },
    },
    ad_sets: creatives.map((c) => ({
      concept_id: c.conceptId,
      name: `adset_${c.conceptId}`,
      ads: [{ name: `ad_${c.conceptId}_h1`, creative_ref: c.id, ai_label: true }],
      audience: 'broad_us_18plus',
      optimization: 'PURCHASE',
      daily_budget_cents: daily,
      start: '2026-10-22T08:00:00-06:00',
      end: '2026-10-25T08:00:00-06:00',
      success_criteria: 'CPA abaixo do alvo com ao menos uma compra',
      kill_criteria: 'Sem compra ao gastar o equilíbrio',
      graduation_rule: 'Duas compras abaixo do alvo',
    })),
    warm_audience_plan: null,
    season_notes: [],
    risks: [],
    assumptions: [`verdict: ${overrides.verdict ?? 'provisional'} (teste)`],
    owner_note: ['Gasto proposto dentro do teto.', 'Aprove até amanhã.'],
  });
}

/** Abre a execução, deixa o A7 escrever o plano e avança até o motor (que abre o cartão). */
export async function runAdsToPropose(
  rig: Rig,
  over: { verdict?: string; dailyBudgetCents?: number } = {},
  between: () => Promise<void> = async () => undefined,
): Promise<{ productId: string; runId: string }> {
  const { productId } = await readyForAds(rig);
  const started = await requestAdsPlan(rig, productId);
  if (!started.started) throw new Error(`não iniciou: ${started.reason} ${started.detail ?? ''}`);
  await rig.orchestrator.advance(started.runId);
  const plan = planFor(
    await envelopeOfJob(rig, productId),
    await approvedCreatives(rig, productId),
    over,
  );
  await runAgent(rig, started.runId, { content: plan });
  await between();
  await rig.orchestrator.advance(started.runId);
  return { productId, runId: started.runId };
}
