/** `IntelBrief`: a saída do A1, Analista de Produto (`.claude/agents/a1-product-analyst.md`). */
import { z } from 'zod';
import { NonNegativeCents } from '../primitives';
import { FactClass, FactKey } from './common';

const strict = z.strictObject;

export const PRODUCT_DECISIONS = ['TEST', 'KIT_ONLY', 'ASK_OWNER', 'REJECT'] as const;
export const ProductDecision = z.enum(PRODUCT_DECISIONS);
export type ProductDecision = z.infer<typeof ProductDecision>;

export const IntelFact = strict({
  key: FactKey,
  value: z.string().min(1).max(500),
  unit: z.string().max(20).nullable(),
  class: FactClass,
  /** De onde veio: `supplier_page`, `owner`, `shopify`, `inference`. */
  source: z.string().min(1).max(200),
  note: z.string().max(500).nullable(),
});

export const ComplianceFlag = strict({
  flag: z.string().min(1).max(120),
  severity: z.enum(['green', 'amber', 'red']),
  evidence: z.string().max(500),
});

export const ScoreCriterion = strict({
  points: z.number().int().min(0),
  max: z.number().int().min(1),
  evidence: z.string().max(500),
});

export const IntelBrief = strict({
  product: strict({
    title_working: z.string().min(1).max(200),
    category: z.string().min(1).max(80),
    source_url: z.string().max(2000),
    supplier: z.string().max(120),
  }),
  facts: z.array(IntelFact).max(120),
  /** `null` enquanto faltar o custo unitário: o A1 para depois dos fatos e pergunta ao dono. */
  landed_cost_cents: NonNegativeCents.nullable(),
  price_floor_cents: NonNegativeCents.nullable(),
  kit_only: z.boolean(),
  duplicates: z.array(strict({ handle: z.string().min(1), reason: z.string().max(300) })),
  compliance_flags: z.array(ComplianceFlag),
  score: z.record(z.string().regex(/^[a-z][a-z0-9_]*$/), ScoreCriterion),
  total: z.number().int().min(0).max(100),
  decision: ProductDecision,
  open_questions: z.array(z.string().max(300)),
});
export type IntelBrief = z.infer<typeof IntelBrief>;
