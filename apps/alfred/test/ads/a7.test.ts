/**
 * O Estrategista de Anúncios (A7) em modo falso, nas ferramentas e no validador de verdade (M6; ADR-047 ponto 9; INV-005, INV-006, INV-011):
 * o plano repete o envelope do E2 (o A7 não define orçamento), usa só criativos aprovados do MESMO conceito do conjunto, leva o rótulo de IA
 * do criativo, nasce PAUSADO, e sem margem ou sem teto do dono nenhum plano é escrito.
 */
import { AdTestPlan, planVerdict, type AdPlanRound } from '@homefy/contracts/agents';
import { uuidv7 } from '@homefy/core';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { readProductEnvelope, toAdPlanRound } from '../../src/ads/envelope';
import { adPlanProblems } from '../../src/ads/plan-check';
import { a7 } from '../../src/agents/fake/a7';
import type { ScriptContext } from '../../src/agents/fake/common';
import { readPlanCreatives } from '../../src/agents/tools/ads';
import { buildToolbox } from '../../src/agents/tools/registry';
import {
  createAgentRig,
  NOW,
  seedArtifact,
  seedProduct,
  toolContext,
  type AgentRig,
} from '../agents/helpers';
import { seedApprovedCreative } from './bench';

let rig: AgentRig;
let productId: string;
let briefId: string;
beforeAll(async () => {
  rig = await createAgentRig();
  productId = await seedProduct(rig, { priceCents: 2990 });
  await rig.admin.query(
    `UPDATE products SET unit_cost_cents = 640, shipping_cost_cents = 300 WHERE id = $1`,
    [productId],
  );
  briefId = await seedArtifact(rig, productId, 'copy', 1, {});
});
afterAll(async () => {
  await rig.close();
});

async function setLimits(limits: Record<string, number>): Promise<void> {
  for (const [key, value] of Object.entries(limits)) {
    await rig.admin.query(
      `INSERT INTO limits (key, value, updated_by) VALUES ($1, $2, 'operator') ON CONFLICT (key) DO UPDATE SET value = EXCLUDED.value`,
      [key, value],
    );
  }
}

const ECONOMICS = {
  'ads.economics.payment_fee_bps': 290,
  'ads.economics.payment_fee_fixed_cents': 30,
  'ads.economics.returns_allowance_bps': 300,
  'ads.economics.taxes_bps': 0,
};
const CAPS = {
  'ads.target_cpa_ratio_bps': 7000,
  'ads.max_test_budget_per_concept_cents': 5000,
  'ads.test_window_days': 3,
  'ads.min_daily_budget_per_adset_cents': 1000,
  'ads.daily_spend_cap_cents': 4000,
  'ads.test_budget_breakeven_multiple': 3,
};

/** O que o orquestrador entrega no job: o envelope do E2 lido com o papel dele (o `agents_rw` não lê `limits`, §5.6); `null` se o E2 não fechou. */
async function jobEnvelope(): Promise<AdPlanRound | null> {
  const env = await readProductEnvelope(rig.admin, productId, { today: '2026-10-11' });
  return env.status === 'ok' ? toAdPlanRound(env.envelope) : null;
}

const context = async (): Promise<ScriptContext> => {
  const adPlan = await jobEnvelope();
  return {
    agent: 'A7',
    input: { product: { id: productId }, adPlan } as never,
    toolbox: buildToolbox('A7', toolContext(rig, productId, { agent: 'A7' as never, adPlan })),
    now: NOW,
    directives: new Set(),
    competitorsFor: () => [],
  };
};

describe('sem dado, sem plano (INV-011)', () => {
  it('sem as taxas do dono o E2 não fecha: a ferramenta diz o que falta e o A7 falso se recusa a escrever', async () => {
    const env = await readProductEnvelope(rig.admin, productId, { today: '2026-10-11' });
    expect(env).toMatchObject({ status: 'missing' });
    expect((env as { missing: string[] }).missing).toEqual([
      'ads.economics.payment_fee_bps',
      'ads.economics.payment_fee_fixed_cents',
      'ads.economics.returns_allowance_bps',
      'ads.economics.taxes_bps',
    ]);
    await expect(a7(await context())).rejects.toThrow(/E2 não fechou/);
  });

  it('com a economia mas sem os tetos do dono, falta cada teto pelo nome da chave', async () => {
    await setLimits(ECONOMICS);
    const env = await readProductEnvelope(rig.admin, productId, { today: '2026-10-11' });
    expect((env as { missing: string[] }).missing.sort()).toEqual(Object.keys(CAPS).sort());
  });
});

describe('com margem e tetos', () => {
  beforeAll(async () => {
    await setLimits({ ...ECONOMICS, ...CAPS });
  });

  it('o envelope bate com a conta da skill: margem US$ 18,43, alvo 70%, máximo de teste US$ 50,00', async () => {
    const env = await readProductEnvelope(rig.admin, productId, { today: '2026-10-11' });
    expect(env.status).toBe('ok');
    if (env.status !== 'ok') return;
    expect(env.envelope).toMatchObject({
      breakevenCpaCents: 1843,
      breakevenRoasMilli: 1623,
      targetCpaCents: 1290, // ⌊1843 × 0,7⌋
      maxTestBudgetPerConceptCents: 5000, // min(teto 5000, 3 × 1843 = 5529)
      dailyPerConceptCents: 1600, // ⌊5000 ÷ 3⌋ = 1666 → US$ 16 inteiros (para baixo), acima do piso de 10
      dailyAccountCapCents: 4000,
      cpmMultiplierMilli: 1000,
    });
  });

  it('sem criativo aprovado não há plano; um criativo ainda não aprovado não conta', async () => {
    expect(await readPlanCreatives(rig.agents, productId)).toEqual([]);
    await expect(a7(await context())).rejects.toThrow(/criativo aprovado/);
  });

  it('com criativos aprovados, o A7 falso escreve um plano que o contrato e o validador aceitam, tudo PAUSADO', async () => {
    for (const [concept, hooks] of [
      ['c1', ['h1', 'h2']],
      ['c2', ['h1']],
      ['c3', ['h1']],
    ] as const) {
      for (const hook of hooks) {
        await seedApprovedCreative(rig.admin, {
          productId,
          briefArtifactId: briefId,
          conceptId: concept,
          hookId: hook,
        });
      }
    }
    const raw = await a7(await context());
    const plan = AdTestPlan.parse(raw);
    expect(planVerdict(plan)).toBe('provisional');
    expect(plan.campaign_structure.testing.status).toBe('PAUSED');
    expect(plan.campaign_structure.scaling.status).toBe('PAUSED');
    // US$ 40,00 de teto diário e US$ 16,00 por conjunto: cabem 2 conjuntos (US$ 32,00), não 3
    expect(plan.ad_sets.map((s) => s.concept_id)).toEqual(['c1', 'c2']);
    expect(plan.ad_sets.every((s) => s.daily_budget_cents === 1600)).toBe(true);
    expect(plan.ad_sets[0]?.ads).toHaveLength(2);
    expect(plan.owner_note[0]).toBe(
      'Gasto diário proposto: US$ 32,00 de US$ 40,00 do teto da conta.',
    );

    const env = await readProductEnvelope(rig.admin, productId, { today: '2026-10-11' });
    const creatives = await readPlanCreatives(rig.agents, productId);
    expect(
      adPlanProblems(plan, { envelope: env.status === 'ok' ? env.envelope : null, creatives }),
    ).toEqual([]);
  });
});

describe('o validador de domínio recusa o plano que foge do E2 ou dos criativos', () => {
  const base = async () => {
    const plan = AdTestPlan.parse(await a7(await context()));
    const env = await readProductEnvelope(rig.admin, productId, { today: '2026-10-11' });
    const creatives = await readPlanCreatives(rig.agents, productId);
    return { plan, ctx: { envelope: env.status === 'ok' ? env.envelope : null, creatives } };
  };

  it('envelope diferente do E2 (o A7 não define orçamento)', async () => {
    const { plan, ctx } = await base();
    const forged = { ...plan, envelope: { ...plan.envelope, target_cpa_cents: 9999 } };
    expect(adPlanProblems(forged, ctx).join(' ')).toContain(
      'envelope.target_cpa_cents é 9999, mas o E2 calculou 1290',
    );
  });

  it('orçamento do conjunto acima do orçamento por conceito do envelope', async () => {
    const { plan, ctx } = await base();
    const forged = structuredClone(plan);
    forged.ad_sets[0]!.daily_budget_cents = 1700;
    expect(adPlanProblems(forged, ctx).join(' ')).toContain(
      'passa do orçamento diário por conceito do envelope (1600)',
    );
  });

  it('criativo que não é do produto, de outro conceito, ou com o rótulo de IA trocado', async () => {
    const { plan, ctx } = await base();
    const stranger = structuredClone(plan);
    stranger.ad_sets[0]!.ads[0]!.creative_ref = uuidv7();
    expect(adPlanProblems(stranger, ctx).join(' ')).toContain(
      'não é um criativo aprovado deste produto',
    );

    const crossed = structuredClone(plan);
    crossed.ad_sets[0]!.ads[0]!.creative_ref = plan.ad_sets[1]!.ads[0]!.creative_ref;
    expect(adPlanProblems(crossed, ctx).join(' ')).toContain('um conceito por conjunto');

    const label = structuredClone(plan);
    label.ad_sets[0]!.ads[0]!.ai_label = false;
    expect(adPlanProblems(label, ctx).join(' ')).toContain('exige o rótulo de IA');
  });

  it('sem envelope (faltou dado) nenhum plano vale', async () => {
    const { plan, ctx } = await base();
    expect(adPlanProblems(plan, { ...ctx, envelope: null })).toEqual([
      'falta dado para a margem ou para os tetos do dono: nenhum plano pode ser escrito',
    ]);
  });
});
