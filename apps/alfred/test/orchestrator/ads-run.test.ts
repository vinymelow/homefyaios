/**
 * O fluxo `PLB-ADS-001` (M6; ADR-047 pontos 2 e 9; INV-005, INV-006, INV-011): do pedido do dono ao cartão do rascunho PAUSADO. O orquestrador
 * recusa o pedido sem dado (a frase diz o que falta), calcula o envelope do E2 e o entrega ao A7 no job, e o motor `ads.propose_test` confere
 * o plano DE NOVO antes de abrir o cartão. Banco e fila de verdade; o A7 é simulado (o plano é escrito aqui, validado pelo contrato).
 */
import { AdTestPlan, type AdPlanRound } from '@homefy/contracts/agents';
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { emit } from '../../src/ledger/emit';
import { loadEvent } from '../../src/ledger/event-job';
import {
  AD_ACCOUNT,
  CAPS,
  ECONOMICS,
  clearAdLimits,
  readyForAds,
  seedAdAccount,
  setAdLimits,
} from '../ads/plan-support';
import {
  INTAKE,
  agentJobs,
  createRig,
  eventsOf,
  lastStep,
  runAgent,
  runOf,
  seedProduct,
  stageOf,
  stepsOf,
  submit,
  type Rig,
} from './rig';

let rig: Rig;
beforeAll(async () => {
  rig = await createRig();
});
afterAll(async () => {
  await rig.close();
});

const ACCOUNT = AD_ACCOUNT;
const setLimits = (limits: Record<string, number>) => setAdLimits(rig, limits);
const clearLimits = () => clearAdLimits(rig);
const readyProduct = (options: { creatives?: boolean } = {}) => readyForAds(rig, options);

/** Força o estado de uma proposta (o executor e o dono fazem isso no sistema vivo; o gatilho de transição fica desligado só nesta transação). */
async function forceProposal(runId: string, status: 'executed' | 'rejected'): Promise<void> {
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
async function approvedCreatives(productId: string): Promise<{ id: string; conceptId: string }[]> {
  const { rows } = await rig.admin.query<{ id: string; concept_id: string }>(
    `SELECT id, concept_id FROM creatives WHERE product_id = $1 ORDER BY concept_id`,
    [productId],
  );
  return rows.map((r) => ({ id: r.id, conceptId: r.concept_id }));
}

/** O envelope que o orquestrador entregou ao A7 no job. */
async function jobEnvelope(productId: string): Promise<AdPlanRound> {
  const found = (await agentJobs(rig)).find((j) => j.data.productId === productId);
  return (found!.data as { adPlan: AdPlanRound }).adPlan;
}

async function request(productId: string, note: string | null = null) {
  const sent = await emit(rig.api, {
    type: 'ads.plan.requested',
    subject: { type: 'product', id: productId },
    actor: 'operator',
    payload: { source: 'owner', note },
  });
  return rig.orchestrator.startFromEvent(await loadEvent(rig.pool, sent.id));
}

/** O plano que o A7 escreveria dentro do envelope (a mesma conta do E2: equilíbrio 1843, alvo 1290, 1700 por conjunto). */
function planFor(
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

/** Abre a execução, deixa o A7 escrever o plano e avança até o motor. */
async function runToPropose(
  over: { verdict?: string; dailyBudgetCents?: number } = {},
  between: () => Promise<void> = async () => undefined,
): Promise<{ productId: string; runId: string }> {
  const { productId } = await readyProduct();
  const started = await request(productId);
  if (!started.started) throw new Error(`não iniciou: ${started.reason} ${started.detail ?? ''}`);
  await rig.orchestrator.advance(started.runId);
  const plan = planFor(await jobEnvelope(productId), await approvedCreatives(productId), over);
  await runAgent(rig, started.runId, { content: plan });
  await between();
  await rig.orchestrator.advance(started.runId);
  return { productId, runId: started.runId };
}

beforeEach(async () => {
  await clearLimits();
  await setLimits({ ...ECONOMICS, ...CAPS });
  await seedAdAccount(rig);
});

describe('o pedido só abre execução com dado (INV-011)', () => {
  it('sem as taxas e os tetos do dono, recusa dizendo o que falta, sem abrir nada', async () => {
    const { productId } = await readyProduct();
    await clearLimits();
    const result = await request(productId);
    expect(result).toMatchObject({ started: false, reason: 'not_ready' });
    const detail = (result as { detail: string }).detail;
    expect(detail).toContain('ads.economics.payment_fee_bps');
    expect(await stageOf(rig, productId)).toBe('AD_TEST_READY');

    // Com a economia mas sem os tetos, a frase passa a listar cada teto pelo nome da chave.
    await setLimits(ECONOMICS);
    const capsMissing = await request(productId);
    expect(capsMissing).toMatchObject({ started: false, reason: 'not_ready' });
    expect((capsMissing as { detail: string }).detail).toContain('ads.daily_spend_cap_cents');
  });

  it('produto fora de AD_TEST_READY ou sem criativo aprovado não recebe plano', async () => {
    const early = await seedProduct(rig);
    await submit(rig, early, INTAKE);
    expect(await request(early)).toMatchObject({ started: false, reason: 'bad_stage' });

    const { productId } = await readyProduct({ creatives: false });
    const result = await request(productId);
    expect(result).toMatchObject({ started: false, reason: 'not_ready' });
    expect((result as { detail: string }).detail).toContain('criativo aprovado');
  });

  it('um segundo pedido com o primeiro andando não abre outra execução', async () => {
    const { productId } = await readyProduct();
    expect((await request(productId)).started).toBe(true);
    expect(await request(productId)).toMatchObject({
      started: false,
      reason: 'active_run_exists',
    });
  });
});

describe('do plano do A7 ao cartão do rascunho pausado', () => {
  it('o A7 recebe o envelope do E2 no job e o motor abre UM cartão `ads.create_paused`', async () => {
    const { productId, runId } = await runToPropose();
    const envelope = await jobEnvelope(productId);
    expect(envelope.envelope).toMatchObject({
      breakevenCpaCents: 1843,
      targetCpaCents: 1290,
      dailyPerConceptCents: 1700,
      dailyAccountCapCents: 4000,
    });

    expect(await lastStep(rig, runId)).toMatchObject({ key: 'propose', status: 'waiting' });
    const proposals = await rig.admin.query<{
      status: string;
      risk: string;
      money_at_risk_cents: string;
      payload: { planArtifactId: string; accountExternalId: string };
      target: { type: string; productId: string };
      proposed_by: string;
    }>(`SELECT * FROM proposals WHERE run_id = $1 AND action_type = 'ads.create_paused'`, [runId]);
    expect(proposals.rows).toHaveLength(1);
    const proposal = proposals.rows[0]!;
    expect(proposal).toMatchObject({
      status: 'pending_policy',
      risk: 'medium',
      proposed_by: 'system',
      target: { type: 'product', productId },
    });
    expect(Number(proposal.money_at_risk_cents)).toBe(3400); // dois conjuntos de US$ 17,00 por dia
    expect(proposal.payload.accountExternalId).toBe(ACCOUNT);

    const proposed = await eventsOf(rig, 'ads.plan.proposed', productId);
    expect(proposed).toHaveLength(1);
    expect(proposed[0]!.payload).toMatchObject({
      planArtifactId: proposal.payload.planArtifactId,
      verdict: 'provisional',
      adSets: 2,
      dailyBudgetCents: 3400,
    });
    // Avançar de novo (evento repetido, varredura) não abre outro cartão.
    await rig.orchestrator.advance(runId);
    const again = await rig.admin.query(`SELECT 1 FROM proposals WHERE run_id = $1`, [runId]);
    expect(again.rows).toHaveLength(1);
    expect(await stageOf(rig, productId)).toBe('AD_TEST_READY');
  });

  it('proposta executada fecha a execução; produto continua em AD_TEST_READY (criar rascunho não ativa nada)', async () => {
    const { productId, runId } = await runToPropose();
    await forceProposal(runId, 'executed');
    await rig.orchestrator.advance(runId);
    expect(await runOf(rig, runId)).toMatchObject({ state: 'done' });
    expect(await stageOf(rig, productId)).toBe('AD_TEST_READY');
    const step = (await stepsOf(rig, runId)).find((x) => x.key === 'propose')!;
    expect(step.status).toBe('succeeded');
    expect(JSON.stringify(step.outcome)).toContain('tudo pausado');
  });

  it('rascunho rejeitado para a execução em BLOCKED com a frase; nada foi criado', async () => {
    const { runId } = await runToPropose();
    await forceProposal(runId, 'rejected');
    await rig.orchestrator.advance(runId);
    const run = await runOf(rig, runId);
    expect(run.state).toBe('blocked');
    expect(JSON.stringify(run.context)).toContain('nada foi criado na Meta');
  });

  it('o plano é conferido DE NOVO: se o teto do dono caiu depois de o A7 escrever, nenhum cartão abre', async () => {
    // O dono baixa o teto diário da conta ANTES de o motor abrir o cartão: os dois conjuntos (US$ 34,00) deixam de caber.
    const { productId, runId } = await runToPropose({}, () =>
      setLimits({ 'ads.daily_spend_cap_cents': 2000 }),
    );
    const run = await runOf(rig, runId);
    expect(run.state).toBe('blocked');
    expect(JSON.stringify(run.context)).toContain('não passou na conferência');
    const proposals = await rig.admin.query(`SELECT 1 FROM proposals WHERE run_id = $1`, [runId]);
    expect(proposals.rows).toHaveLength(0);
    expect(await eventsOf(rig, 'ads.plan.proposed', productId)).toHaveLength(0);
  });

  it('plano `needs_input` nunca vira cartão', async () => {
    const { runId } = await runToPropose({ verdict: 'needs_input' });
    expect((await runOf(rig, runId)).state).toBe('blocked');
    const proposals = await rig.admin.query(`SELECT 1 FROM proposals WHERE run_id = $1`, [runId]);
    expect(proposals.rows).toHaveLength(0);
  });

  it('sem conta de anúncios pronta (não ingerível), o cartão não abre e a frase diz o motivo', async () => {
    const { runId } = await runToPropose({}, async () => {
      await rig.admin.query(`UPDATE ad_accounts SET ingestible = false WHERE external_id = $1`, [
        ACCOUNT,
      ]);
    });
    const run = await runOf(rig, runId);
    expect(run.state).toBe('blocked');
    expect(JSON.stringify(run.context)).toContain('conta de anúncios');
    const proposals = await rig.admin.query(`SELECT 1 FROM proposals WHERE run_id = $1`, [runId]);
    expect(proposals.rows).toHaveLength(0);
  });
});
