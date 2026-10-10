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
  validation_report: strict({
    passed: z.boolean(),
    errors: z.array(z.string().max(300)).max(50),
    self_check: z.array(z.string().max(300)).max(50),
  }),
});
export type HtmlFragment = z.infer<typeof HtmlFragment>;
