/**
 * `AdTestPlan`: a saída do A7, Estrategista de Anúncios (AGENTS-MANUAL §12; ADR-047 ponto 9). As chaves seguem a ficha do agente
 * (`.claude/agents/a7-ads-strategist.md`, bloco `<output>`).
 *
 * O A7 NÃO define orçamento: o envelope vem do E2 (`get_margin_envelope`) e o plano só o repete. O contrato impõe o que dá para conferir sem
 * ler o conteúdo: tudo nasce `PAUSED` (INV-006), um conceito por conjunto, os anúncios de um conjunto vêm do mesmo conceito, cada nome é
 * único, o orçamento de cada conjunto cabe no máximo por conceito e a soma cabe no teto diário da conta. O que depende de fora (o criativo
 * ter PASS do Auditor, o envelope ser o do E2 e não outro, o teto do dono existir) é do validador de domínio do runtime (T-608).
 */
import { z } from 'zod';

const strict = z.strictObject;

const Text = z.string().min(1).max(600);

/** De onde vem cada número de um critério: regra do dono (`limits`), valor observado ou suposição (ficha do A7, `<rules>`). */
export const CRITERION_SOURCES = ['owner_rule', 'observed', 'assumption'] as const;

export const AD_PLAN_VERDICTS = ['firm', 'provisional', 'needs_input'] as const;
export const AdPlanVerdict = z.enum(AD_PLAN_VERDICTS);
export type AdPlanVerdict = z.infer<typeof AdPlanVerdict>;

export const AdPlanEnvelope = strict({
  breakeven_cpa_cents: z.number().int().min(0).safe(),
  /** Em milésimos (1,623 = 1623), como o E2 devolve. */
  breakeven_roas_milli: z.number().int().min(0).safe(),
  target_cpa_cents: z.number().int().min(0).safe(),
  max_test_budget_per_concept_cents: z.number().int().min(0).safe(),
  daily_account_cap_cents: z.number().int().min(0).safe(),
  /** Multiplicador sazonal do CPM em milésimos (1,0 = 1000). */
  cpm_multiplier_milli: z.number().int().min(1).safe(),
  source: Text,
});

const PlannedCampaign = strict({
  name: z.string().min(1).max(200),
  objective: z.literal('OUTCOME_SALES'),
  budget_mode: z.enum(['ABO', 'CBO', 'ADVANTAGE_PLUS']),
  /** Tudo nasce pausado (INV-006); o contrato não aceita outro valor. */
  status: z.literal('PAUSED'),
});

export const PlannedAd = strict({
  name: z.string().min(1).max(200),
  /** O criativo aprovado (`creatives.id`) de que o anúncio parte. */
  creative_ref: z.uuid(),
  /** Marcado quando o criativo tem gente, voz ou cena realista gerada por IA (a ativação exige o rótulo confirmado, ADR-047 ponto 2). */
  ai_label: z.boolean(),
});

export const PlannedAdSet = strict({
  concept_id: z.string().regex(/^c[1-9]\d?$/),
  name: z.string().min(1).max(200),
  ads: z.array(PlannedAd).min(1).max(6),
  audience: z.literal('broad_us_18plus'),
  optimization: z.literal('PURCHASE'),
  daily_budget_cents: z.number().int().min(1).safe(),
  /** Datas ISO (UTC) do teste planejado; a ativação é outra ação (`ads.activate`). */
  start: z.iso.datetime({ offset: true }),
  end: z.iso.datetime({ offset: true }),
  success_criteria: Text,
  kill_criteria: Text,
  graduation_rule: Text,
});

/** Primeira linha de `assumptions`: o veredito do preflight (ficha do A7, `<output>`). */
export const PREFLIGHT_VERDICT_LINE = /^verdict:\s*(firm|provisional|needs_input)\b/i;

export const AdTestPlan = strict({
  envelope: AdPlanEnvelope,
  campaign_structure: strict({
    testing: PlannedCampaign,
    scaling: PlannedCampaign,
  }),
  ad_sets: z.array(PlannedAdSet).min(1).max(5),
  warm_audience_plan: z.string().max(1000).nullable(),
  season_notes: z.array(Text).max(10),
  risks: z.array(Text).max(10),
  /** `assumptions[0]` é o veredito do preflight. */
  assumptions: z.array(Text).min(1).max(30),
  /** Duas linhas em português para o dono: gasto diário proposto contra o teto, e a data até a qual o plano precisa de aprovação. */
  owner_note: z.array(Text).length(2),
}).superRefine((plan, ctx) => {
  const names = new Set<string>();
  const concepts = new Set<string>();
  let total = 0;
  plan.ad_sets.forEach((set, i) => {
    const dup = (name: string, path: (string | number)[]) => {
      if (names.has(name)) {
        ctx.addIssue({
          code: 'custom',
          message: `nome repetido: ${name}`,
          path,
        });
      }
      names.add(name);
    };
    dup(set.name, ['ad_sets', i, 'name']);
    set.ads.forEach((ad, j) => dup(ad.name, ['ad_sets', i, 'ads', j, 'name']));
    if (concepts.has(set.concept_id)) {
      ctx.addIssue({
        code: 'custom',
        message: `dois conjuntos para o conceito ${set.concept_id}: um conceito por conjunto`,
        path: ['ad_sets', i, 'concept_id'],
      });
    }
    concepts.add(set.concept_id);
    if (set.daily_budget_cents > plan.envelope.max_test_budget_per_concept_cents) {
      ctx.addIssue({
        code: 'custom',
        message: 'o orçamento do conjunto passa do máximo por conceito do envelope',
        path: ['ad_sets', i, 'daily_budget_cents'],
      });
    }
    if (Date.parse(set.end) <= Date.parse(set.start)) {
      ctx.addIssue({
        code: 'custom',
        message: 'o fim do teste vem depois do início',
        path: ['ad_sets', i, 'end'],
      });
    }
    total += set.daily_budget_cents;
  });
  if (total > plan.envelope.daily_account_cap_cents) {
    ctx.addIssue({
      code: 'custom',
      message: 'a soma dos orçamentos diários passa do teto diário da conta',
      path: ['ad_sets'],
    });
  }
  if (!PREFLIGHT_VERDICT_LINE.test(plan.assumptions[0] ?? '')) {
    ctx.addIssue({
      code: 'custom',
      message: 'assumptions[0] precisa começar com "verdict: firm|provisional|needs_input"',
      path: ['assumptions', 0],
    });
  }
});
export type AdTestPlan = z.infer<typeof AdTestPlan>;

/** O veredito do preflight, lido da primeira suposição (`null` se não houver). */
export function planVerdict(plan: Pick<AdTestPlan, 'assumptions'>): AdPlanVerdict | null {
  const match = PREFLIGHT_VERDICT_LINE.exec(plan.assumptions[0] ?? '');
  return match ? (match[1]!.toLowerCase() as AdPlanVerdict) : null;
}
