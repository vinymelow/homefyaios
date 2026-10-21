/**
 * O que se confere no plano do A7 olhando para FORA dele (M6; ADR-047 ponto 9): o contrato (`AdTestPlan`) já conferiu o que se vê só no plano
 * (tudo pausado, um conceito por conjunto, nomes únicos, orçamento dentro do máximo por conceito, soma dentro do teto diário, veredito na
 * primeira suposição). Aqui entra o que depende do banco: o envelope é o do E2 (o A7 não define orçamento), cada anúncio aponta um criativo
 * aprovado do MESMO conceito do conjunto, e o rótulo de IA bate com o do criativo. Devolve as frases, em português; vazio = o plano vale.
 */
import type { AdTestPlan } from '@homefy/contracts/agents';
import type { PlanCreative } from '../agents/tools/ads';
import type { AdPlanRound } from '@homefy/contracts/agents';

export interface PlanCheckContext {
  /** O envelope do E2 que o orquestrador entregou; `null` se faltou dado (então nenhum plano vale). */
  envelope: AdPlanRound['envelope'] | null;
  /** Os criativos aprovados do produto. */
  creatives: readonly PlanCreative[];
}

export function adPlanProblems(plan: AdTestPlan, ctx: PlanCheckContext): string[] {
  const problems: string[] = [];
  const env = ctx.envelope;
  if (env === null) {
    return ['falta dado para a margem ou para os tetos do dono: nenhum plano pode ser escrito'];
  }

  const copied: [string, number, number][] = [
    ['breakeven_cpa_cents', plan.envelope.breakeven_cpa_cents, env.breakevenCpaCents],
    ['breakeven_roas_milli', plan.envelope.breakeven_roas_milli, env.breakevenRoasMilli],
    ['target_cpa_cents', plan.envelope.target_cpa_cents, env.targetCpaCents],
    [
      'max_test_budget_per_concept_cents',
      plan.envelope.max_test_budget_per_concept_cents,
      env.maxTestBudgetPerConceptCents,
    ],
    ['daily_account_cap_cents', plan.envelope.daily_account_cap_cents, env.dailyAccountCapCents],
    ['cpm_multiplier_milli', plan.envelope.cpm_multiplier_milli, env.cpmMultiplierMilli],
  ];
  for (const [field, got, want] of copied) {
    if (got !== want) {
      problems.push(
        `envelope.${field} é ${got}, mas o E2 calculou ${want}: copie o envelope de get_margin_envelope, o plano não define orçamento`,
      );
    }
  }

  const byId = new Map(ctx.creatives.map((c) => [c.id, c]));
  plan.ad_sets.forEach((set, i) => {
    if (set.daily_budget_cents > env.dailyPerConceptCents) {
      problems.push(
        `ad_sets[${i}].daily_budget_cents (${set.daily_budget_cents}) passa do orçamento diário por conceito do envelope (${env.dailyPerConceptCents})`,
      );
    }
    set.ads.forEach((ad, j) => {
      const creative = byId.get(ad.creative_ref);
      const at = `ad_sets[${i}].ads[${j}]`;
      if (creative === undefined) {
        problems.push(
          `${at}.creative_ref não é um criativo aprovado deste produto (list_audited_creatives)`,
        );
        return;
      }
      if (creative.conceptId !== set.concept_id) {
        problems.push(
          `${at}: o criativo é do conceito ${creative.conceptId}, mas o conjunto é do ${set.concept_id}; um conceito por conjunto`,
        );
      }
      if (ad.ai_label !== creative.aiDisclosure) {
        problems.push(
          `${at}.ai_label é ${String(ad.ai_label)}, mas o criativo ${creative.aiDisclosure ? 'exige' : 'não tem'} o rótulo de IA`,
        );
      }
    });
  });
  return problems;
}
