/** `HtmlFragment`: a saída do A4, Construtor de Página (o HTML que a Shopify renderiza dentro da descrição). */
import { z } from 'zod';

const strict = z.strictObject;

/** O tamanho máximo do HTML da página (§10.2). */
export const MAX_HTML_BYTES = 60 * 1024;

export const PAGE_SECTIONS = [
  'promise',
  'visual_proof',
  'benefits',
  'how_it_works',
  'specs',
  'shipping_returns',
  'faq',
  'guarantee',
] as const;
export const PageSection = z.enum(PAGE_SECTIONS);
export type PageSection = z.infer<typeof PageSection>;

export const HtmlFragment = strict({
  html: z.string().max(MAX_HTML_BYTES),
  bytes: z.number().int().min(0).max(MAX_HTML_BYTES),
  sections: z.array(PageSection).max(PAGE_SECTIONS.length),
  images_used: z
    .array(
      strict({
        url: z.string().max(2000),
        alt: z.string().min(1).max(200),
        role: z.enum(['in_scale', 'in_use', 'detail', 'packshot']),
      }),
    )
    .max(20),
  missing_assets: z
    .array(
      strict({
        need: z.string().min(1).max(200),
        why: z.string().max(300),
        for_agent: z.string().max(60),
      }),
    )
    .max(10),
  /**
   * O que falta no TEMA da loja (ADR-060): o A4 nunca altera o tema nem compensa a falta dentro da descrição; relata, e o dono ajusta no
   * editor de temas. `class_mistake` é o número do erro da aula (1 a 9; `null` quando é um pedido do dono que pertence ao tema e não cai
   * em nenhum). Páginas antigas, de antes da ADR-060, não têm o campo e leem como vazio.
   */
  theme_gaps: z
    .array(
      strict({
        missing: z.string().min(1).max(160),
        class_mistake: z.number().int().min(1).max(9).nullable(),
        effect: z.string().min(1).max(200),
      }),
    )
    .max(12)
    .default([]),
  validation_report: strict({
    passed: z.boolean(),
    errors: z.array(z.string().max(300)).max(50),
    self_check: z.array(z.string().max(300)).max(50),
  }),
});
export type HtmlFragment = z.infer<typeof HtmlFragment>;
