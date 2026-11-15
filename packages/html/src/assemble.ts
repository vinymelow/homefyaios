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
  /**
   * Prova visual: uma imagem ou várias (até 3), cada uma com legenda. Sem imagem do CDN da Shopify a seção é omitida (a falta vai para
   * `missing_assets`).
   */
  proof?: PageImage | readonly PageImage[] | null;
  benefits: { lead?: string; text: string }[];
  steps?: string[];
  specs: { label: string; value: string }[];
  /** Uma imagem logo abaixo da tabela de especificações (o que vem na caixa). Mesma regra de hospedagem da prova visual. */
  specsImage?: PageImage | null;
  shippingLine: string;
  returnsLine: string;
  faq: { q: string; a: string }[];
  guarantee?: { title: string; text: string } | null;
}

export interface AssembleOptions {
  /** Consciência alta (`product_aware`, `most_aware`) usa a segunda ordem de seções. */
  awareness?: 'unaware' | 'problem_aware' | 'solution_aware' | 'product_aware' | 'most_aware';
  /** A cor de destaque da página (hexadecimal de 6 dígitos). Padrão: um verde-água sóbrio. */
  accent?: string;
}

export const escapeHtml = (text: string): string =>
  text.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;');

const e = escapeHtml;

// --- Visual (ADR-061) ---------------------------------------------------------------------------------------------------
// O tema da loja não estiliza as classes `hf-*`, então o visual vai INLINE, dentro da lista fechada de `style` (allowlist.ts). Sem
// `position`, sem `url()`, sem função, sem `display:none`. Sem estado de passagem do mouse nem consulta de largura: tudo em coluna, que
// é o que o celular pede, e cartões que se ajustam sozinhos.

const INK = '#1b2430';
const MUTED = '#566170';
const LINE = '#dfe6ea';
const SOFT = '#f5f8f9';
const DEFAULT_ACCENT = '#0f7f86';
const HEX6 = /^#[0-9a-f]{6}$/;

/** Mistura a cor com branco (`amount` de 0 a 1 de branco): o fundo suave do destaque, sempre em 6 dígitos. */
function tint(hex: string, amount: number): string {
  const channel = (i: number) => {
    const v = Number.parseInt(hex.slice(1 + i * 2, 3 + i * 2), 16);
    return Math.round(v + (255 - v) * amount)
      .toString(16)
      .padStart(2, '0');
  };
  return `#${channel(0)}${channel(1)}${channel(2)}`;
}

/** Escreve `prop:valor;` na ordem dada, em minúsculas: o mesmo texto que o sanitizador devolveria. */
const st = (...declarations: string[]): string => declarations.map((d) => `${d};`).join('');

interface Palette {
  accent: string;
  soft: string;
}

function paletteOf(accent: string | undefined): Palette {
  const base = accent && HEX6.test(accent.toLowerCase()) ? accent.toLowerCase() : DEFAULT_ACCENT;
  return { accent: base, soft: tint(base, 0.9) };
}

const H3 = (): string =>
  st(
    'font-size:20px',
    'line-height:1.25',
    'font-weight:700',
    'margin:0 0 12px',
    `color:${INK}`,
    'text-transform:none',
  );

/** A imagem encaixada numa moldura (cartão suave), com a legenda dentro dela. */
const imageBlock = (image: PageImage, last: boolean, frame: string): string => {
  const src = safeImageSrc(image.src);
  if (!src) return '';
  const { alt, caption, width = 800, height = 800 } = image;
  return (
    `<div style="${st(`background-color:${frame}`, `border:1px solid ${LINE}`, 'border-radius:18px', 'padding:8px', last ? 'margin:0' : 'margin:0 0 12px')}">` +
    `<img src="${e(src)}" alt="${e(alt)}" width="${width}" height="${height}" loading="lazy" style="${st('display:block', 'width:100%', 'height:auto', 'border-radius:12px')}">` +
    `<p style="${st('font-size:13px', 'line-height:1.4', `color:${MUTED}`, 'margin:8px 6px 2px')}"><em>${e(caption)}</em></p></div>`
  );
};

/** Depois do destaque em negrito o texto abre uma frase nova: primeira letra maiúscula (só a letra, nenhuma palavra muda). */
const upperFirst = (text: string): string => text.charAt(0).toUpperCase() + text.slice(1);

const imagesOf = (proof: PageContent['proof']): PageImage[] =>
  !proof ? [] : Array.isArray(proof) ? [...proof] : [proof as PageImage];

/** Cada seção é uma função da página inteira, para a ordem ser só uma lista de nomes. */
const COMPONENTS: Record<PageSectionName, (c: PageContent, p: Palette) => string | null> = {
  promise: (c, p) =>
    `<div class="hf-promise" style="${st(`background-color:${p.soft}`, 'border-radius:16px', 'padding:22px 18px', 'margin:0 0 20px')}">` +
    `<h2 style="${st('font-size:26px', 'line-height:1.2', 'font-weight:700', 'margin:0 0 10px', `color:${INK}`, 'text-transform:none')}">${e(c.headline)}</h2>` +
    `<p style="${st('font-size:16px', 'line-height:1.55', 'margin:0', `color:${MUTED}`)}">${e(c.subheadline)}</p></div>`,
  visual_proof: (c, p) => {
    const blocks = imagesOf(c.proof)
      .slice(0, 3)
      .filter((image) => safeImageSrc(image.src) !== null);
    if (blocks.length === 0) return null;
    return `<div class="hf-proof" style="${st('margin:0 0 20px')}">${blocks.map((image, i) => imageBlock(image, i === blocks.length - 1, p.soft)).join('')}</div>`;
  },
  benefits: (c, p) =>
    `<div class="hf-benefits" style="${st('margin:0 0 20px')}"><h3 style="${H3()}">Why you'll like it</h3>` +
    `<ul style="${st('list-style:none', 'margin:0', 'padding:0', 'display:flex', 'flex-direction:column', 'gap:10px')}">${c.benefits
      .map(
        (b) =>
          `<li style="${st(`background-color:${SOFT}`, `border:1px solid ${LINE}`, 'border-radius:14px', 'padding:14px 16px', 'font-size:15px', 'line-height:1.5', `color:${INK}`)}">${b.lead ? `<strong style="${st('display:block', 'font-size:16px', 'font-weight:700', 'margin:0 0 2px', `color:${p.accent}`)}">${e(b.lead)}</strong>` : ''}${e(b.lead ? upperFirst(b.text) : b.text)}</li>`,
      )
      .join('')}</ul></div>`,
  how_it_works: (c) =>
    c.steps && c.steps.length > 0
      ? `<div class="hf-steps" style="${st(`border:1px solid ${LINE}`, 'border-radius:14px', 'padding:16px', 'margin:0 0 20px')}"><h3 style="${H3()}">How it works</h3>` +
        `<ol style="${st('margin:0', 'padding-left:22px', 'font-size:15px', 'line-height:1.5', `color:${INK}`)}">${c.steps
          .map(
            (step, i, all) =>
              `<li style="${st(i === all.length - 1 ? 'margin:0' : 'margin:0 0 8px', `color:${INK}`)}">${e(step)}</li>`,
          )
          .join('')}</ol></div>`
      : null,
  specs: (c, p) => {
    const rows = c.specs
      .map(
        (s, i) =>
          `<tr style="${st(`background-color:${i % 2 === 0 ? SOFT : '#ffffff'}`)}"><th style="${st('text-align:left', 'vertical-align:top', 'width:38%', 'padding:10px 12px', 'font-size:14px', 'font-weight:500', `color:${MUTED}`)}">${e(s.label)}</th><td style="${st('vertical-align:top', 'padding:10px 12px', 'font-size:14px', 'font-weight:600', `color:${INK}`)}">${e(s.value)}</td></tr>`,
      )
      .join('');
    const image = c.specsImage ? imageBlock(c.specsImage, true, p.soft) : '';
    return (
      `<div class="hf-specs" style="${st('margin:0 0 20px')}"><h3 style="${H3()}">Specifications</h3>` +
      `<div style="${st(`border:1px solid ${LINE}`, 'border-radius:14px', 'overflow:hidden')}"><table style="${st('width:100%', 'border-collapse:collapse')}"><tbody>${rows}</tbody></table></div>` +
      (image ? `<div style="${st('margin:14px 0 0')}">${image}</div>` : '') +
      '</div>'
    );
  },
  shipping_returns: (c) =>
    `<div class="hf-ship" style="${st(`background-color:${SOFT}`, `border:1px solid ${LINE}`, 'border-radius:14px', 'padding:16px', 'margin:0 0 20px')}"><h3 style="${H3()}">Shipping and returns</h3>` +
    `<p style="${st('font-size:14px', 'line-height:1.5', 'margin:0 0 6px', `color:${INK}`)}">${e(c.shippingLine)}</p>` +
    `<p style="${st('font-size:14px', 'line-height:1.5', 'margin:0', `color:${INK}`)}">${e(c.returnsLine)}</p></div>`,
  faq: (c) =>
    `<div class="hf-faq" style="${st('margin:0 0 20px')}"><h3 style="${H3()}">Questions</h3>${c.faq
      .map(
        (f) =>
          `<details style="${st(`border:1px solid ${LINE}`, 'border-radius:12px', 'padding:12px 14px', 'margin:0 0 8px')}"><summary style="${st('font-size:15px', 'font-weight:600', `color:${INK}`)}">${e(f.q)}</summary><p style="${st('font-size:14px', 'line-height:1.55', 'margin:8px 0 0', `color:${MUTED}`)}">${e(f.a)}</p></details>`,
      )
      .join('')}</div>`,
  guarantee: (c, p) =>
    c.guarantee
      ? `<div class="hf-guarantee" style="${st(`background-color:${p.soft}`, 'border-radius:14px', 'padding:16px', 'margin:0 0 20px')}"><h3 style="${H3()}">${e(c.guarantee.title)}</h3><p style="${st('font-size:14px', 'line-height:1.5', 'margin:0', `color:${INK}`)}">${e(c.guarantee.text)}</p></div>`
      : null,
};

/** A página do produto: os componentes na ordem do celular, uns após os outros, sem nada fora deles. */
export function assemblePage(content: PageContent, options: AssembleOptions = {}): string {
  const order =
    options.awareness === 'product_aware' || options.awareness === 'most_aware'
      ? SECTION_ORDER_PRODUCT_AWARE
      : SECTION_ORDER_DEFAULT;
  const palette = paletteOf(options.accent);
  return order
    .map((section) => COMPONENTS[section](content, palette))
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
