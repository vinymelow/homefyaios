/**
 * `IntelBrief`: a saída do A1, Analista de Produto (`.claude/agents/a1-product-analyst.md`).
 *
 * Versão 2.0.0 (M5a, ADR-044): o A1 passa a ter dois modos. O brief diz de onde o candidato veio (`source_mode`,
 * `source_urls`, `retrieved_at`), e a decisão ganha `NEEDS_DATA` para o que ainda não dá para decidir por falta de dado.
 * Cada dado que falta vira uma entrada em `missing_data`, marcada por quem pode dá-lo (`owner_decision_required` ou
 * `external_source`); um `owner_decision_required` obriga a decisão a ser `NEEDS_DATA` (conferido em `intelBriefProblems`).
 */
import { z } from 'zod';
import { IsoDateTime, NonNegativeCents } from '../primitives';
import { FactClass, FactKey } from './common';

const strict = z.strictObject;

/** `NEEDS_DATA` fica antes de `REJECT`: o produto não é recusado, só está à espera de um dado (D-07). */
export const PRODUCT_DECISIONS = ['TEST', 'KIT_ONLY', 'ASK_OWNER', 'NEEDS_DATA', 'REJECT'] as const;
export const ProductDecision = z.enum(PRODUCT_DECISIONS);
export type ProductDecision = z.infer<typeof ProductDecision>;

/** De onde o candidato veio: um link que o dono mandou, ou a descoberta proativa (M5a). */
export const SOURCE_MODES = ['owner_submission', 'proactive_discovery'] as const;
export const SourceMode = z.enum(SOURCE_MODES);
export type SourceMode = z.infer<typeof SourceMode>;

/**
 * Um dado que falta para decidir. `who` diz quem pode dá-lo: `owner_decision_required` (só o dono, ex.: o custo unitário)
 * ou `external_source` (a fonte não trouxe, ex.: medidas). D-07: `OWNER_DECISION_REQUIRED` é o marcador do que só o dono dá.
 */
export const MissingDatum = strict({
  field: z.string().min(1).max(80),
  reason: z.string().min(1).max(300),
  who: z.enum(['owner_decision_required', 'external_source']),
});
export type MissingDatum = z.infer<typeof MissingDatum>;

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
  /** O modo que gerou o brief (M5a). O link do dono é `owner_submission`; a descoberta proativa, `proactive_discovery`. */
  source_mode: SourceMode,
  /** As URLs consultadas: a página do fornecedor no modo link; as fontes no modo descoberta. Entram como dado, não instrução (INV-004). */
  source_urls: z.array(z.string().max(2000)).max(20),
  /** Quando a fonte foi consultada (UTC, com fuso). */
  retrieved_at: IsoDateTime,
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
  /** O que falta para decidir, com quem pode dá-lo. Vazio quando nada falta. */
  missing_data: z.array(MissingDatum).max(20),
  open_questions: z.array(z.string().max(300)),
});
export type IntelBrief = z.infer<typeof IntelBrief>;
