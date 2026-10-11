/**
 * A biblioteca de componentes da página (skill `pdp-assembly`, IMPLEMENTATION.md §10.2) como código: a MESMA marcação que o
 * Construtor de Página (A4) deve escrever, gerada de dados. Serve ao A4 em modo falso e às ferramentas (`list_components`), e
 * é a prova de que a marcação das skills passa no `validateHtml`. Texto sempre escapado; imagem só do CDN da Shopify.
 */
import {
  SECTION_ORDER_DEFAULT,
  SECTION_ORDER_PRODUCT_AWARE,
  type PageSectionName,
} from './validate';
import { safeImageSrc } from './url';

export interface PageImage {
  src: string;
  alt: string;
  caption: string;
  width?: number;
  height?: number;
}

export interface PageContent {
  headline: string;
  subheadline: string;
  /** Prova visual: sem imagem do CDN da Shopify a seção é omitida (a falta vai para `missing_assets`). */
  proof?: PageImage | null;
  benefits: { lead?: string; text: string }[];
  steps?: string[];
  specs: { label: string; value: string }[];
  shippingLine: string;
  returnsLine: string;
  faq: { q: string; a: string }[];
  guarantee?: { title: string; text: string } | null;
}

export interface AssembleOptions {
  /** Consciência alta (`product_aware`, `most_aware`) usa a segunda ordem de seções. */
  awareness?: 'unaware' | 'problem_aware' | 'solution_aware' | 'product_aware' | 'most_aware';
}

export const escapeHtml = (text: string): string =>
  text.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;');

const e = escapeHtml;

/** Cada seção é uma função da página inteira, para a ordem ser só uma lista de nomes. */
const COMPONENTS: Record<PageSectionName, (c: PageContent) => string | null> = {
  promise: (c) =>
    `<div class="hf-promise"><h2>${e(c.headline)}</h2><p>${e(c.subheadline)}</p></div>`,
  visual_proof: (c) => {
    const src = c.proof ? safeImageSrc(c.proof.src) : null;
    if (!c.proof || !src) return null;
    const { alt, caption, width = 800, height = 800 } = c.proof;
    return `<div class="hf-proof"><img src="${e(src)}" alt="${e(alt)}" width="${width}" height="${height}" loading="lazy" style="width:100%;height:auto;"><p><em>${e(caption)}</em></p></div>`;
  },
  benefits: (c) =>
    `<div class="hf-benefits"><h3>Why you'll like it</h3><ul>${c.benefits
      .map((b) => `<li>${b.lead ? `<strong>${e(b.lead)}</strong> — ` : ''}${e(b.text)}</li>`)
      .join('')}</ul></div>`,
  how_it_works: (c) =>
    c.steps && c.steps.length > 0
      ? `<div class="hf-steps"><h3>How it works</h3><ol>${c.steps.map((s) => `<li>${e(s)}</li>`).join('')}</ol></div>`
      : null,
  specs: (c) =>
    `<div class="hf-specs"><h3>Specifications</h3><table style="width:100%;border-collapse:collapse;"><tbody>${c.specs
      .map(
        (s) =>
          `<tr><th style="text-align:left;padding:6px 8px;">${e(s.label)}</th><td style="padding:6px 8px;">${e(s.value)}</td></tr>`,
      )
      .join('')}</tbody></table></div>`,
  shipping_returns: (c) =>
    `<div class="hf-ship"><h3>Shipping and returns</h3><p>${e(c.shippingLine)}</p><p>${e(c.returnsLine)}</p></div>`,
  faq: (c) =>
    `<div class="hf-faq"><h3>Questions</h3>${c.faq
      .map((f) => `<details><summary>${e(f.q)}</summary><p>${e(f.a)}</p></details>`)
      .join('')}</div>`,
  guarantee: (c) =>
    c.guarantee
      ? `<div class="hf-guarantee"><h3>${e(c.guarantee.title)}</h3><p>${e(c.guarantee.text)}</p></div>`
      : null,
};

/** A página do produto: os componentes na ordem do celular, uns após os outros, sem nada fora deles. */
export function assemblePage(content: PageContent, options: AssembleOptions = {}): string {
  const order =
    options.awareness === 'product_aware' || options.awareness === 'most_aware'
      ? SECTION_ORDER_PRODUCT_AWARE
      : SECTION_ORDER_DEFAULT;
  return order
    .map((section) => COMPONENTS[section](content))
    .filter((html): html is string => html !== null)
    .join('');
}

/** A marcação de cada componente com marcadores `{...}`, como a skill a descreve (a ferramenta `list_components`). */
export const COMPONENT_TEMPLATES: Readonly<Record<PageSectionName, string>> = {
  promise: '<div class="hf-promise"><h2>{headline}</h2><p>{subheadline}</p></div>',
  visual_proof:
    '<div class="hf-proof"><img src="https://cdn.shopify.com/..." alt="{alt}" width="800" height="800" loading="lazy" style="width:100%;height:auto;"><p><em>{caption}</em></p></div>',
  benefits:
    '<div class="hf-benefits"><h3>Why you\'ll like it</h3><ul><li><strong>{outcome}</strong> — {fact}</li></ul></div>',
  how_it_works: '<div class="hf-steps"><h3>How it works</h3><ol><li>{step}</li></ol></div>',
  specs:
    '<div class="hf-specs"><h3>Specifications</h3><table style="width:100%;border-collapse:collapse;"><tbody><tr><th style="text-align:left;padding:6px 8px;">{label}</th><td style="padding:6px 8px;">{value}</td></tr></tbody></table></div>',
  shipping_returns:
    '<div class="hf-ship"><h3>Shipping and returns</h3><p>{shipping_line}</p><p>{returns_summary}</p></div>',
  faq: '<div class="hf-faq"><h3>Questions</h3><details><summary>{question}</summary><p>{answer}</p></details></div>',
  guarantee: '<div class="hf-guarantee"><h3>{title}</h3><p>{text}</p></div>',
};
