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
   * Os números de destaque do produto, em fichas logo abaixo da promessa ("6" "massage heads"). Até 4. Só valor que é FACT, com a unidade
   * do fato: o texto é lido pelo Auditor como qualquer linha da página.
   */
  highlights?: { value: string; label: string }[];
  /** A imagem de abertura, dentro do bloco escuro da promessa (o produto sozinho, de estúdio). Mesma regra de hospedagem das demais. */
  hero?: PageImage | null;
  /**
   * Prova visual: uma imagem ou várias (até 3), cada uma com legenda. Sem imagem do CDN da Shopify a seção é omitida (a falta vai para
   * `missing_assets`).
   */
  proof?: PageImage | readonly PageImage[] | null;
  /**
   * Os benefícios. Um benefício com `image` abre um bloco de "reportagem" (foto, título, uma linha); os sem imagem viram uma lista
   * única com divisórias. Mostra no máximo 3 reportagens; o que passar disso desce para a lista.
   */
  benefits: { lead?: string; text: string; image?: PageImage }[];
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

const INK = '#16212a';
const MUTED = '#566170';
const LINE = '#dfe6ea';
const SOFT = '#f4f7f8';
const DARK = '#0d1618';
const DARK_CARD = '#18242a';
const ON_DARK = '#ffffff';
const ON_DARK_MUTED = '#b9c8cb';
const DEFAULT_ACCENT = '#2fc4c9';
const HEX6 = /^#[0-9a-f]{6}$/;

/** Mistura a cor com branco (`amount` de 0 a 1 de branco): o fundo suave do destaque, sempre em 6 dígitos. */
function mix(hex: string, toward: number, amount: number): string {
  const channel = (i: number) => {
    const v = Number.parseInt(hex.slice(1 + i * 2, 3 + i * 2), 16);
    return Math.round(v + (toward - v) * amount)
      .toString(16)
      .padStart(2, '0');
  };
  return `#${channel(0)}${channel(1)}${channel(2)}`;
}
const tint = (hex: string, amount: number): string => mix(hex, 255, amount);
/** A mesma cor mais escura (para texto sobre fundo claro, com contraste). */
const shade = (hex: string, amount: number): string => mix(hex, 0, amount);

/** Escreve `prop:valor;` na ordem dada, em minúsculas: o mesmo texto que o sanitizador devolveria. */
const st = (...declarations: string[]): string => declarations.map((d) => `${d};`).join('');

interface Palette {
  /** O destaque sobre fundo escuro. */
  accent: string;
  /** O destaque sobre fundo claro (a mesma cor, escurecida). */
  deep: string;
  soft: string;
}

function paletteOf(accent: string | undefined): Palette {
  const base = accent && HEX6.test(accent.toLowerCase()) ? accent.toLowerCase() : DEFAULT_ACCENT;
  return { accent: base, deep: shade(base, 0.45), soft: tint(base, 0.9) };
}

const H3 = (): string =>
  st(
    'font-size:22px',
    'line-height:1.2',
    'font-weight:800',
    'margin:0 0 14px',
    `color:${INK}`,
    'text-transform:none',
  );

const photo = (image: PageImage, radius: string): string => {
  const src = safeImageSrc(image.src);
  if (!src) return '';
  const { alt, width = 800, height = 800 } = image;
  return `<img src="${e(src)}" alt="${e(alt)}" width="${width}" height="${height}" loading="lazy" style="${st('display:block', 'width:100%', 'height:auto', `border-radius:${radius}`)}">`;
};

/** Uma imagem com a legenda embaixo, sem moldura (o que faz o produto parecer de catálogo, não de painel). */
const imageBlock = (image: PageImage): string =>
  photo(image, '16px') &&
  `${photo(image, '16px')}<p style="${st('font-size:13px', 'line-height:1.4', `color:${MUTED}`, 'margin:8px 4px 0')}"><em>${e(image.caption)}</em></p>`;

/** Depois do destaque em negrito o texto abre uma frase nova: primeira letra maiúscula (só a letra, nenhuma palavra muda). */
const upperFirst = (text: string): string => text.charAt(0).toUpperCase() + text.slice(1);

const imagesOf = (proof: PageContent['proof']): PageImage[] =>
  !proof ? [] : Array.isArray(proof) ? [...proof] : [proof as PageImage];

/** Cada seção é uma função da página inteira, para a ordem ser só uma lista de nomes. */
const COMPONENTS: Record<PageSectionName, (c: PageContent, p: Palette) => string | null> = {
  // O bloco de abertura: escuro, a promessa, as fichas de número e a imagem do produto dentro dele.
  promise: (c, p) => {
    const tiles = (c.highlights ?? []).slice(0, 4);
    const hero = c.hero ? photo(c.hero, '16px') : '';
    return (
      `<div class="hf-promise" style="${st(`background-color:${DARK}`, 'border-radius:22px', 'padding:28px 18px 18px', 'margin:0 0 14px')}">` +
      `<h2 style="${st('font-size:30px', 'line-height:1.12', 'font-weight:800', 'margin:0 0 12px', `color:${ON_DARK}`, 'text-transform:none')}">${e(c.headline)}</h2>` +
      `<p style="${st('font-size:16px', 'line-height:1.55', 'margin:0 0 20px', `color:${ON_DARK_MUTED}`)}">${e(c.subheadline)}</p>` +
      (tiles.length > 0
        ? `<ul style="${st('list-style:none', 'margin:0 0 18px', 'padding:0', 'display:flex', 'flex-wrap:wrap', 'gap:10px')}">${tiles
            .map(
              (t) =>
                `<li style="${st('list-style:none', 'overflow:hidden', `background-color:${DARK_CARD}`, 'border-radius:14px', 'padding:14px 10px', 'flex:1 1 130px', 'text-align:center')}"><strong style="${st('display:block', 'font-size:28px', 'line-height:1.1', 'font-weight:800', `color:${p.accent}`)}">${e(t.value)}</strong><span style="${st('display:block', 'font-size:13px', 'line-height:1.3', 'margin:4px 0 0', `color:${ON_DARK_MUTED}`)}">${e(t.label)}</span></li>`,
            )
            .join('')}</ul>`
        : '') +
      hero +
      '</div>'
    );
  },
  // As fotos: uma sozinha ocupa a largura; duas ficam lado a lado; três = a primeira grande e as outras duas lado a lado.
  visual_proof: (c) => {
    const images = imagesOf(c.proof)
      .slice(0, 3)
      .filter((image) => safeImageSrc(image.src) !== null);
    if (images.length === 0) return null;
    const big = images.length === 1 || images.length === 3 ? images.slice(0, 1) : [];
    const pair = images.slice(big.length);
    const cell = (image: PageImage): string =>
      `<div style="${st('flex:1 1 150px', 'min-width:0')}">${imageBlock(image)}</div>`;
    return (
      `<div class="hf-proof" style="${st('margin:0 0 28px')}">` +
      big
        .map((image) => `<div style="${st('margin:0 0 12px')}">${imageBlock(image)}</div>`)
        .join('') +
      (pair.length > 0
        ? `<div style="${st('display:flex', 'flex-wrap:wrap', 'gap:12px')}">${pair.map(cell).join('')}</div>`
        : '') +
      '</div>'
    );
  },
  // Benefícios: os que têm foto são "reportagens" (foto, título, uma linha, sem caixa); os demais, UMA lista com divisórias. Evita a
  // pilha de caixinhas iguais (recusada pelo dono em 15/11/2026, ADR-061).
  benefits: (c) => {
    const items = c.benefits.map((b) => ({
      ...b,
      ok: b.image !== undefined && safeImageSrc(b.image.src) !== null,
    }));
    let stories = 0;
    const withStory = items.map((b) => (b.ok && stories < 3 ? ((stories += 1), true) : false));
    const story = c.benefits
      .map((b, i) => ({ b, i }))
      .filter(({ i }) => withStory[i])
      .map(
        ({ b }) =>
          `<li style="${st('list-style:none', 'overflow:hidden', 'margin:0 0 26px')}">${photo(b.image as PageImage, '16px')}${b.lead ? `<strong style="${st('display:block', 'font-size:20px', 'line-height:1.25', 'font-weight:800', 'margin:14px 0 4px', `color:${INK}`)}">${e(b.lead)}</strong>` : ''}<span style="${st('display:block', 'font-size:15px', 'line-height:1.55', b.lead ? 'margin:0' : 'margin:14px 0 0', `color:${MUTED}`)}">${e(b.lead ? upperFirst(b.text) : b.text)}</span></li>`,
      )
      .join('');
    const rowsOf = c.benefits.map((b, i) => ({ b, i })).filter(({ i }) => !withStory[i]);
    const rows = rowsOf
      .map(({ b }, n) => {
        const last = n === rowsOf.length - 1;
        return `<li style="${st('list-style:none', 'overflow:hidden', 'padding:14px 0', ...(last ? [] : [`border-bottom:1px solid ${LINE}`]), 'font-size:15px', 'line-height:1.5', `color:${MUTED}`)}">${b.lead ? `<strong style="${st('display:block', 'font-size:16px', 'line-height:1.3', 'font-weight:700', 'margin:0 0 2px', `color:${INK}`)}">${e(b.lead)}</strong>` : ''}${e(b.lead ? upperFirst(b.text) : b.text)}</li>`;
      })
      .join('');
    return (
      `<div class="hf-benefits" style="${st('margin:0 0 28px')}"><h3 style="${H3()}">Why you'll like it</h3>` +
      (story ? `<ul style="${st('list-style:none', 'margin:0', 'padding:0')}">${story}</ul>` : '') +
      (rows
        ? `<ul style="${st('list-style:none', 'margin:0', 'padding:2px 18px', `background-color:${SOFT}`, 'border-radius:16px')}">${rows}</ul>`
        : '') +
      '</div>'
    );
  },
  // Passos: o número vai num círculo de destaque, o texto ao lado (sem caixa).
  how_it_works: (c, p) =>
    c.steps && c.steps.length > 0
      ? `<div class="hf-steps" style="${st('margin:0 0 28px')}"><h3 style="${H3()}">How it works</h3>` +
        `<ol style="${st('list-style:none', 'margin:0', 'padding:0')}">${c.steps
          .map(
            (step, i, all) =>
              `<li style="${st('list-style:none', 'overflow:hidden', 'display:flex', 'gap:14px', 'align-items:center', i === all.length - 1 ? 'margin:0' : 'margin:0 0 14px', 'font-size:16px', 'line-height:1.45', `color:${INK}`)}"><span style="${st('flex:0 0 auto', 'width:34px', 'height:34px', 'line-height:34px', 'text-align:center', 'border-radius:50%', 'font-weight:800', `background-color:${p.accent}`, `color:${DARK}`)}">${i + 1}</span><span style="${st('min-width:0')}">${e(step)}</span></li>`,
          )
          .join('')}</ol></div>`
      : null,
  specs: (c) => {
    const rows = c.specs
      .map(
        (s, i) =>
          `<tr style="${st(`background-color:${i % 2 === 0 ? SOFT : '#ffffff'}`)}"><th style="${st('text-align:left', 'vertical-align:top', 'width:38%', 'padding:11px 14px', 'white-space:normal', 'font-size:14px', 'font-weight:500', `color:${MUTED}`)}">${e(s.label)}</th><td style="${st('vertical-align:top', 'padding:11px 14px', 'white-space:normal', 'font-size:14px', 'font-weight:600', `color:${INK}`)}">${e(s.value)}</td></tr>`,
      )
      .join('');
    const image = c.specsImage ? imageBlock(c.specsImage) : '';
    return (
      `<div class="hf-specs" style="${st('margin:0 0 28px')}"><h3 style="${H3()}">Specifications</h3>` +
      `<div style="${st(`border:1px solid ${LINE}`, 'border-radius:16px', 'overflow:hidden')}"><table style="${st('width:100%', 'margin:0', 'border-collapse:collapse')}"><tbody>${rows}</tbody></table></div>` +
      (image ? `<div style="${st('margin:16px 0 0')}">${image}</div>` : '') +
      '</div>'
    );
  },
  shipping_returns: (c) =>
    `<div class="hf-ship" style="${st(`background-color:${SOFT}`, 'border-radius:16px', 'padding:18px', 'margin:0 0 28px')}"><h3 style="${H3()}">Shipping and returns</h3>` +
    `<p style="${st('font-size:14px', 'line-height:1.5', 'margin:0 0 6px', `color:${INK}`)}">${e(c.shippingLine)}</p>` +
    `<p style="${st('font-size:14px', 'line-height:1.5', 'margin:0', `color:${INK}`)}">${e(c.returnsLine)}</p></div>`,
  faq: (c) =>
    `<div class="hf-faq" style="${st('margin:0 0 28px')}"><h3 style="${H3()}">Questions</h3>${c.faq
      .map(
        (f) =>
          `<details style="${st(`border-bottom:1px solid ${LINE}`, 'padding:14px 2px')}"><summary style="${st('font-size:16px', 'font-weight:600', `color:${INK}`)}">${e(f.q)}</summary><p style="${st('font-size:15px', 'line-height:1.55', 'margin:10px 0 0', `color:${MUTED}`)}">${e(f.a)}</p></details>`,
      )
      .join('')}</div>`,
  guarantee: (c, p) =>
    c.guarantee
      ? `<div class="hf-guarantee" style="${st(`background-color:${DARK}`, 'border-radius:18px', 'padding:20px 18px', 'margin:0 0 28px')}"><h3 style="${st('font-size:20px', 'line-height:1.2', 'font-weight:800', 'margin:0 0 8px', `color:${p.accent}`, 'text-transform:none')}">${e(c.guarantee.title)}</h3><p style="${st('font-size:15px', 'line-height:1.5', 'margin:0', `color:${ON_DARK}`)}">${e(c.guarantee.text)}</p></div>`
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
