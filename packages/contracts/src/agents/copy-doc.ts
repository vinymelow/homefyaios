/**
 * `CopyDoc`: a saída do A3, Estrategista e Redator. Frase sem fato não existe (INV-020): toda afirmação da página cita
 * ao menos um `fact_id`. O banco confere o resto (os ids existem e são do mesmo produto, `copy_claims`).
 */
import { z } from 'zod';
import { VisualBlueprint } from './visual-blueprint';

const strict = z.strictObject;

export const AWARENESS_LEVELS = [
  'unaware',
  'problem_aware',
  'solution_aware',
  'product_aware',
  'most_aware',
] as const;
export const AwarenessLevel = z.enum(AWARENESS_LEVELS);

const FactIds = z.array(z.uuid()).min(1, 'sem fato, sem frase');

export const PageBenefit = strict({ text: z.string().min(1).max(240), fact_ids: FactIds });
export const PageStep = strict({ step: z.string().min(1).max(240), fact_ids: FactIds });
export const PageUseCase = strict({ text: z.string().min(1).max(240), fact_ids: FactIds });
export const PageObjection = strict({
  objection: z.string().min(1).max(160),
  answer: z.string().min(1).max(240),
  fact_ids: FactIds,
});
export const PageFaq = strict({
  q: z.string().min(1).max(120),
  a: z.string().min(1).max(240),
  fact_ids: FactIds,
});

export const CopyDoc = strict({
  /** `THIN_FACTS`: faltam fatos para escrever sem inventar; a página vem vazia e `facts_needed` diz o que falta. */
  status: z.enum(['OK', 'THIN_FACTS']),
  strategy: strict({
    awareness: AwarenessLevel,
    angle: z.string().max(80),
    backup_angle: z.string().max(80),
    offer: strict({
      offer_id: z.string().max(80).nullable(),
      bundle: z.string().max(120).nullable(),
      guarantee: z.string().max(200).nullable(),
    }),
    season_frame: z.string().max(80).nullable(),
    rationale: z.string().max(1000),
    evidence_refs: z.array(z.string().max(200)).max(30),
  }),
  page: strict({
    headline: z.string().max(80),
    subheadline: z.string().max(160),
    benefits: z.array(PageBenefit).max(6),
    how_it_works: z.array(PageStep).max(6),
    use_cases: z.array(PageUseCase).max(5),
    objections: z.array(PageObjection).max(6),
    faq: z.array(PageFaq).max(8),
    shipping_line: z.string().max(240),
    guarantee_line: z.string().max(200).nullable(),
    cta: z.string().max(40),
  }),
  ad_blocks: strict({
    headlines_by_awareness: strict({
      problem_aware: z.array(z.string().max(80)).max(8),
      solution_aware: z.array(z.string().max(80)).max(8),
      product_aware: z.array(z.string().max(80)).max(8),
    }),
    primary_texts: strict({
      short: z.string().max(200),
      medium: z.string().max(500),
      long: z.string().max(1200),
    }),
  }),
  /**
   * O roteiro visual da página (M5b, ADR-046): os ativos que ela precisa, cada um preso a uma referência real do produto e aos fatos. Vazio é
   * válido (a página usa só a mídia que existe); cópias antigas, de antes do M5b, não o têm e leem como vazio.
   */
  visual_blueprint: VisualBlueprint.default([]),
  seo: strict({ title_tag: z.string().max(70), meta_description: z.string().max(170) }),
  dropped_claims: z.array(strict({ claim: z.string().max(300), reason: z.string().max(300) })),
  facts_needed: z.array(z.string().max(200)),
}).superRefine((doc, ctx) => {
  if (doc.status === 'THIN_FACTS') {
    if (doc.facts_needed.length === 0) {
      ctx.addIssue({
        code: 'custom',
        path: ['facts_needed'],
        message: 'THIN_FACTS exige dizer quais fatos faltam',
      });
    }
    return;
  }
  const { page } = doc;
  const rules: [string, number, number, number][] = [
    ['benefits', page.benefits.length, 3, 6],
    ['faq', page.faq.length, 3, 8],
  ];
  for (const [field, n, min, max] of rules) {
    if (n < min || n > max) {
      ctx.addIssue({
        code: 'custom',
        path: ['page', field],
        message: `${field}: de ${min} a ${max} itens (veio ${n})`,
      });
    }
  }
  if (page.headline.trim() === '' || page.cta.trim() === '') {
    ctx.addIssue({
      code: 'custom',
      path: ['page'],
      message: 'título e chamada não podem ser vazios',
    });
  }
});
export type CopyDoc = z.infer<typeof CopyDoc>;

/** Todas as frases da página com os fatos que as sustentam: a base das linhas de `copy_claims` e do `check_claims`. */
export interface PageClaim {
  /** `c01`, `c02`...: estável pela ordem em que aparecem na página. */
  claimId: string;
  /** Onde está: `benefits[0]`, `faq[2].a`. */
  location: string;
  text: string;
  factIds: string[];
}

export function pageClaims(doc: CopyDoc): PageClaim[] {
  const claims: Omit<PageClaim, 'claimId'>[] = [];
  const add = (location: string, text: string, factIds: string[]): void => {
    claims.push({ location, text, factIds });
  };
  doc.page.benefits.forEach((b, i) => add(`benefits[${i}]`, b.text, b.fact_ids));
  doc.page.how_it_works.forEach((s, i) => add(`how_it_works[${i}]`, s.step, s.fact_ids));
  doc.page.use_cases.forEach((u, i) => add(`use_cases[${i}]`, u.text, u.fact_ids));
  doc.page.objections.forEach((o, i) => add(`objections[${i}].answer`, o.answer, o.fact_ids));
  doc.page.faq.forEach((f, i) => add(`faq[${i}].a`, f.a, f.fact_ids));
  return claims.map((c, i) => ({ claimId: `c${String(i + 1).padStart(2, '0')}`, ...c }));
}
