/**
 * O roteiro do modo falso do A7, o Estrategista de Anúncios (INV-013): chama as MESMAS ferramentas de leitura (`get_margin_envelope`,
 * `list_audited_creatives`) e escreve um `AdTestPlan` determinístico: um conjunto por conceito aprovado, o orçamento do envelope, tudo
 * PAUSADO. O veredito é sempre `provisional`: a conta ainda não tem histórico de conversão (skill `ads-meta-preflight`), e é honesto dizê-lo.
 */
import { formatUsd } from '../../channels/format';
import { call, type FakeScript, type Json } from './common';

const DAY_MS = 86_400_000;

export const a7: FakeScript = async (ctx) => {
  const env = (await call(ctx, 'get_margin_envelope')) as Json;
  if (!env.ok) throw new Error(`o E2 não fechou o envelope: ${env.reason}`);
  const list = (await call(ctx, 'list_audited_creatives')) as Json;
  const creatives = (list.creatives ?? []) as {
    id: string;
    conceptId: string;
    hookId: string;
    aiDisclosure: boolean;
  }[];
  if (creatives.length === 0) throw new Error('não há criativo aprovado para o plano');

  const concepts = [...new Set(creatives.map((c) => c.conceptId))].sort();
  // Quantos conjuntos cabem no teto diário da conta, com o orçamento por conceito do envelope.
  const fit = Math.max(1, Math.floor(env.dailyAccountCapCents / env.dailyPerConceptCents));
  const chosen = concepts.slice(0, Math.min(fit, 3));

  const short = `p${ctx.input.product.id.slice(0, 8)}`;
  const start = new Date(Math.floor(ctx.now.getTime() / DAY_MS) * DAY_MS + DAY_MS + 14 * 3_600_000);
  const days = Math.max(1, Math.ceil(env.maxTestBudgetPerConceptCents / env.dailyPerConceptCents));
  const end = new Date(start.getTime() + days * DAY_MS);

  const adSets = chosen.map((conceptId) => ({
    concept_id: conceptId,
    name: `${short} · ${conceptId}`,
    ads: creatives
      .filter((c) => c.conceptId === conceptId)
      .slice(0, 6)
      .map((c) => ({
        name: `${short} · ${conceptId} · ${c.hookId}`,
        creative_ref: c.id,
        ai_label: c.aiDisclosure,
      })),
    audience: 'broad_us_18plus' as const,
    optimization: 'PURCHASE' as const,
    daily_budget_cents: env.dailyPerConceptCents,
    start: start.toISOString(),
    end: end.toISOString(),
    success_criteria: `Compra com CPA no máximo no alvo de ${formatUsd(env.targetCpaCents)} (fonte: regra do dono aplicada ao E2).`,
    kill_criteria: `Pausar se o gasto passar do máximo de teste de ${formatUsd(env.maxTestBudgetPerConceptCents)} sem compra (fonte: E2).`,
    graduation_rule:
      'Promover ao escalonamento só pela regra do dono, com dado fresco e rastreio conferido (sem número inventado).',
  }));
  const total = adSets.reduce((sum, s) => sum + s.daily_budget_cents, 0);

  return {
    envelope: {
      breakeven_cpa_cents: env.breakevenCpaCents,
      breakeven_roas_milli: env.breakevenRoasMilli,
      target_cpa_cents: env.targetCpaCents,
      max_test_budget_per_concept_cents: env.maxTestBudgetPerConceptCents,
      daily_account_cap_cents: env.dailyAccountCapCents,
      cpm_multiplier_milli: env.cpmMultiplierMilli,
      source: env.source,
    },
    campaign_structure: {
      testing: {
        name: `TEST · ${short}`,
        objective: 'OUTCOME_SALES',
        budget_mode: 'ABO',
        status: 'PAUSED',
      },
      scaling: {
        name: `SCALE · ${short}`,
        objective: 'OUTCOME_SALES',
        budget_mode: 'CBO',
        status: 'PAUSED',
      },
    },
    ad_sets: adSets,
    warm_audience_plan: null,
    season_notes:
      env.cpmMultiplierMilli > 1000 ? ['CPM em alta nesta janela: o CPA esperado sobe.'] : [],
    risks: env.peakExceedsBreakeven
      ? ['No pico de CPM o CPA esperado passa do equilíbrio: não escalar.']
      : [],
    assumptions: [
      'verdict: provisional — a conta ainda não tem histórico de conversão; nenhum passo de escala e nenhuma previsão.',
      '[gate:economics] margem e tetos vêm do E2 e dos limites do dono',
      '[gate:measurement] rastreio Shopify × Meta ainda não conferido',
    ],
    owner_note: [
      `Gasto diário proposto: ${formatUsd(total)} de ${formatUsd(env.dailyAccountCapCents)} do teto da conta.`,
      `Aprovar até ${start.toISOString().slice(0, 10)}; tudo nasce pausado.`,
    ],
  };
};
