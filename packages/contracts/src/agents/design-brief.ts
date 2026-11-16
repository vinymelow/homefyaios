/**
 * `DesignBrief`: o brief de design de uma página de produto (ADR-063). É o que o A4 passa a entregar para a camada visual: os
 * dados do produto, a direção e o conteúdo de cada bloco do mestre (`knowledge/frameworks/pdp-design-master.md`), cada frase
 * presa a fatos. O TEXTO do prompt que vai à ferramenta de design não é escrito pelo modelo: o código o monta a partir deste
 * brief (`renderDesignPrompt`), então a parte fixa nunca muda e nenhum número entra sem fato.
 *
 * O que não tem fato vira MARCADOR (`placeholders`, em maiúsculas), que aparece no prompt como `{{NOME}}` e na página com
 * `data-ph`. Bloco sem fato fica `null` e sai da arquitetura.
 */
import { z } from 'zod';

const strict = z.strictObject;

export const DESIGN_BRIEF_VERSION = '1.0.0';

const FactIds = z.array(z.uuid()).min(1, 'sem fato, sem frase').max(12);
const Line = z.string().min(1).max(240);

/** Nome de marcador: `SHIPPING_PROMISE`, `REVIEWS[]`. */
export const PLACEHOLDER_NAME = /^[A-Z][A-Z0-9_]*(\[\])?$/;
export const PlaceholderName = z
  .string()
  .regex(PLACEHOLDER_NAME, 'marcador em MAIÚSCULAS, com _')
  .max(40);

/** Os marcadores que uma página nova costuma levar até existirem dados reais (política, avaliações, contato). */
export const DEFAULT_PLACEHOLDERS = [
  'SHIPPING_PROMISE',
  'DELIVERY_TIME',
  'GUARANTEE',
  'RATING',
  'REVIEW_COUNT',
  'REVIEWS[]',
  'UGC_MEDIA[]',
  'SUPPORT_EMAIL',
] as const;

const FactLine = strict({ text: Line, fact_ids: FactIds });
const Card = strict({ title: z.string().min(1).max(60), text: Line, fact_ids: FactIds });

export const DesignBrief = strict({
  contract_version: z.literal(DESIGN_BRIEF_VERSION),
  product: strict({
    name: z.string().min(1).max(120),
    url: z.url().max(500),
    price_cents: z.number().int().min(1),
    /** Só com preço anterior real (`urgency-truth-check`); sem isso, `null` e a página não mostra "de/por". */
    compare_at_cents: z.number().int().min(1).nullable(),
    variants: z.array(z.string().min(1).max(40)).max(12),
  }),
  category_role: z.string().min(1).max(60),
  /** Referência de ESTRUTURA e movimento, nunca de texto, imagem, cor ou fonte (ADR-062). */
  layout_reference: z.url().max(500).nullable(),
  brand_direction: z.string().min(1).max(900),
  facts: z.array(FactLine).min(1).max(40),
  placeholders: z.array(PlaceholderName).max(30),
  banned: z.array(z.string().min(1).max(80)).max(24),
  headline_direction: z.string().min(1).max(80),
  blocks: strict({
    problem: FactLine.nullable(),
    steps: z.array(Card).max(3),
    feature_cards: z.array(Card).max(6),
    guide: strict({
      title: z.string().min(1).max(60),
      columns: z
        .array(strict({ label: z.string().min(1).max(40), value: z.string().min(1).max(60) }))
        .min(2)
        .max(3),
      fact_ids: FactIds,
    }).nullable(),
    without_with: strict({
      without: z.array(z.string().min(1).max(80)).min(2).max(5),
      with: z.array(z.string().min(1).max(80)).min(2).max(5),
      fact_ids: FactIds,
    }).nullable(),
    big_figure: strict({
      figure: z.string().min(1).max(20),
      caption: z.string().min(1).max(60),
      fact_ids: FactIds,
    }).nullable(),
    use_case: FactLine.nullable(),
    box: z.array(z.string().min(1).max(60)).max(10),
    specs: z
      .array(strict({ label: z.string().min(1).max(40), value: z.string().min(1).max(80) }))
      .max(16),
    faq_topics: z.array(z.string().min(1).max(40)).min(1).max(10),
  }),
  assets: z
    .array(
      strict({
        name: z.string().min(1).max(60),
        brief: z.string().min(1).max(240),
        ratio: z.string().regex(/^\d{1,2}:\d{1,2}$/),
      }),
    )
    .min(1)
    .max(16),
}).superRefine((brief, ctx) => {
  if (
    brief.product.compare_at_cents !== null &&
    brief.product.compare_at_cents <= brief.product.price_cents
  )
    ctx.addIssue({
      code: 'custom',
      path: ['product', 'compare_at_cents'],
      message: 'o preço anterior tem de ser maior que o preço',
    });
});
export type DesignBrief = z.infer<typeof DesignBrief>;
