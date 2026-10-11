/**
 * DTOs dos fatos do produto (`GET /api/products/:id/facts`, `POST /api/products/:id/facts/:factId/verify`),
 * IMPLEMENTATION.md §5.2, §11.2 e §13.2 (aba "Fatos": chave, valor, classe, fonte, botão "confirmar").
 *
 * Um fato não se edita, ele é substituído (`product_facts`, G-30). "Confirmar" é o dono dizendo "isto é verdade": a API grava
 * uma linha nova, do mesmo valor, com `verified_by = operator`, e marca a anterior como substituída. É a ÚNICA forma de um
 * fato ganhar a confiança do dono, e só ela promove uma INFERENCE a FACT (G-39).
 */
import { z } from 'zod';
import { IsoDateTime, Uuid } from '../primitives';

export const FACT_CLASS_VIEWS = ['FACT', 'INFERENCE', 'CLAIM', 'UNVERIFIED'] as const;
export const FactClassView = z.enum(FACT_CLASS_VIEWS);
export type FactClassView = z.infer<typeof FactClassView>;

/** De onde o fato veio: a página que o agente leu (conteúdo de fora, só a estrutura extraída é guardada, INV-004). */
export const FactEvidenceView = z.strictObject({
  id: Uuid,
  kind: z.string(),
  url: z.string().nullable(),
  fetchedAt: IsoDateTime,
});

export const FactView = z.strictObject({
  id: Uuid,
  /** `dimensions.height`, `power.watts`, `material`. */
  key: z.string(),
  value: z.string(),
  unit: z.string().nullable(),
  class: FactClassView,
  evidence: FactEvidenceView.nullable(),
  /** `operator`: o dono confirmou. `null`: ninguém confirmou. */
  verifiedBy: z.literal('operator').nullable(),
  verifiedAt: IsoDateTime.nullable(),
  /** Preenchido quando outro fato o substituiu (o histórico nunca se apaga, INV-006). */
  supersededBy: Uuid.nullable(),
  createdAt: IsoDateTime,
  /** Quantas frases da copy citam este fato. */
  citedBy: z.number().int().min(0),
});
export type FactView = z.infer<typeof FactView>;

export const ProductFactsQuery = z.object({
  /** Com `1`, devolve também os fatos substituídos (o histórico). */
  history: z
    .enum(['0', '1'])
    .default('0')
    .transform((v) => v === '1'),
});
export type ProductFactsQuery = z.infer<typeof ProductFactsQuery>;

/** Os fatos ativos primeiro, por chave; com `history`, os substituídos depois. */
export const ProductFacts = z.strictObject({ items: z.array(FactView) });
export type ProductFacts = z.infer<typeof ProductFacts>;

export const FactVerifyRequest = z.strictObject({});
export type FactVerifyRequest = z.infer<typeof FactVerifyRequest>;

export const FactVerifyResponse = z.strictObject({
  /** O fato novo, confirmado. */
  fact: FactView,
  /** O fato que ele substituiu. */
  replaced: Uuid,
});
export type FactVerifyResponse = z.infer<typeof FactVerifyResponse>;
