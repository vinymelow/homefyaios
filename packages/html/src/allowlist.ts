/**
 * A lista fechada do HTML da página (IMPLEMENTATION.md §10.2, ADR-035). Tudo o que não está aqui é removido. Estender a
 * lista é uma decisão de segurança: mude aqui, acrescente o caso ao corpus de teste e leia a ADR-035.
 */

/** Tags permitidas e os atributos que cada uma aceita (além de `class` e `style`, que valem em todas). */
export const ALLOWED_TAGS: Readonly<Record<string, readonly string[]>> = {
  section: [],
  div: [],
  h2: [],
  h3: [],
  p: [],
  ul: [],
  ol: [],
  li: [],
  strong: [],
  em: [],
  span: [],
  br: [],
  img: ['src', 'alt', 'width', 'height', 'loading'],
  figure: [],
  figcaption: [],
  table: [],
  thead: [],
  tbody: [],
  tfoot: [],
  tr: [],
  th: [],
  td: [],
  caption: [],
  details: [],
  summary: [],
  a: ['href'],
};

/** Elementos sem conteúdo: nunca têm filhos. */
export const VOID_TAGS: ReadonlySet<string> = new Set(['br', 'img']);

/**
 * Elementos descartados COM o conteúdo: o texto de dentro é código, estilo ou controle, nunca prosa. Qualquer outra tag
 * fora da lista é "desembrulhada": a tag some e o texto fica (um `<font>` não pode custar um parágrafo).
 */
export const DROP_WITH_CONTENT: ReadonlySet<string> = new Set([
  'script',
  'style',
  'iframe',
  'frame',
  'frameset',
  'object',
  'embed',
  'applet',
  'svg',
  'math',
  'template',
  'noscript',
  'noembed',
  'noframes',
  'textarea',
  'select',
  'option',
  'optgroup',
  'title',
  'head',
  'meta',
  'link',
  'base',
  'input',
  'button',
  'audio',
  'video',
  'source',
  'track',
  'canvas',
  'plaintext',
  'xmp',
  'listing',
  'portal',
  'slot',
  'datalist',
  'output',
  'form',
]);

/** Hospedagem aceita para imagens: só o CDN da própria Shopify, sempre por HTTPS. */
export const IMAGE_HOST = 'cdn.shopify.com';

/** `class` só aceita tokens do próprio tema do Homefy (`hf-*`): nenhuma classe do tema da loja, nenhuma utilitária. */
export const CLASS_TOKEN = /^hf-[a-z0-9]+(?:-[a-z0-9]+)*$/;
export const MAX_CLASS_TOKENS = 6;
export const MAX_CLASS_TOKEN_LENGTH = 40;

export const LOADING_VALUES: ReadonlySet<string> = new Set(['lazy', 'eager']);
export const DIMENSION = /^\d{1,5}$/;
export const MAX_ALT_LENGTH = 200;

/** Profundidade máxima de aninhamento aceita; abaixo disso o ramo é descartado. */
export const MAX_DEPTH = 40;
/** Entrada acima disto nem é analisada. */
export const MAX_INPUT_CHARS = 2_000_000;
/** O tamanho máximo do HTML da página (§10.2). */
export const MAX_PAGE_BYTES = 60 * 1024;

// --- CSS ---------------------------------------------------------------------------------------------
const LENGTH = String.raw`(?:0|-?\d{1,4}(?:\.\d{1,2})?(?:px|em|rem|%|vw))`;
const SPACING = new RegExp(String.raw`^${LENGTH}(?: ${LENGTH}){0,3}$`);
/** `margin` aceita `auto` (centralizar: `0 auto`); `padding` não. */
const MARGIN = new RegExp(String.raw`^(?:auto|${LENGTH})(?: (?:auto|${LENGTH})){0,3}$`);
const SIZE = new RegExp(String.raw`^(?:auto|${LENGTH})$`);
const MAX_SIZE = new RegExp(String.raw`^(?:none|${LENGTH})$`);
const ONE_LENGTH = new RegExp(String.raw`^${LENGTH}$`);
/** Cor: só hexadecimal de 3 ou 6 dígitos (nada de função, nome ou variável) e `transparent`. */
const HEX = String.raw`#(?:[0-9a-f]{3}|[0-9a-f]{6})`;
const COLOR = new RegExp(String.raw`^(?:transparent|${HEX})$`);
/** Borda: espessura de 1 a 4 px, `solid` ou `dashed`, cor hexadecimal. Sem `url()` e sem imagem de borda. */
const BORDER = new RegExp(String.raw`^(?:0|none|[1-4]px (?:solid|dashed) ${HEX})$`);
const SHADOW = /^0 \d{1,2}px \d{1,2}px (?:#[0-9a-f]{6}|#[0-9a-f]{8})$/;
const TRACK = String.raw`(?:1fr|auto|${LENGTH})`;

/**
 * Propriedades de `style` permitidas e o formato exato do valor. Sem `url()`, sem funções, sem `\`, sem `@`, sem `position`,
 * `z-index` e `display:none` (nada que sobreponha o tema da loja ou esconda texto por estilo). A primeira rodada (ADR-035) deixava só
 * as dez propriedades de caixa e tabela; sem cor, fundo, borda e colunas, as classes `hf-*` (que o tema não estiliza) saíam como
 * texto puro. A ADR-061 acrescenta o necessário para um visual de loja: cor, fundo, borda, cantos, sombra leve, flex e grade simples,
 * tamanho de fonte de 11 a 40 px. Cada valor tem formato fechado.
 */
export const ALLOWED_CSS: Readonly<Record<string, RegExp>> = {
  width: SIZE,
  height: SIZE,
  'max-width': MAX_SIZE,
  // Filho de flex que leva texto: sem isto uma palavra longa alarga a linha em vez de quebrar.
  'min-width': ONE_LENGTH,
  margin: MARGIN,
  'margin-top': SIZE,
  'margin-bottom': SIZE,
  'margin-left': SIZE,
  'margin-right': SIZE,
  padding: SPACING,
  'padding-top': ONE_LENGTH,
  'padding-bottom': ONE_LENGTH,
  'padding-left': ONE_LENGTH,
  'padding-right': ONE_LENGTH,
  'text-align': /^(?:left|right|center|justify)$/,
  'border-collapse': /^(?:collapse|separate)$/,
  'vertical-align': /^(?:top|middle|bottom|baseline)$/,
  'font-weight': /^(?:normal|bold|[1-9]00)$/,
  'font-style': /^(?:normal|italic)$/,
  'font-size': /^(?:1[1-9]|[23]\d|40)px$/,
  'line-height': /^(?:1(?:\.\d{1,2})?|2|(?:1[1-9]|[2-5]\d)px)$/,
  'letter-spacing': /^(?:0|0?\.\d{1,2}em)$/,
  'text-transform': /^(?:none|uppercase)$/,
  color: COLOR,
  'background-color': COLOR,
  border: BORDER,
  'border-top': BORDER,
  'border-bottom': BORDER,
  'border-left': BORDER,
  'border-right': BORDER,
  'border-radius': SPACING,
  'box-shadow': SHADOW,
  display: /^(?:block|inline|inline-block|flex|inline-flex|grid)$/,
  'flex-direction': /^(?:row|column)$/,
  'flex-wrap': /^(?:wrap|nowrap)$/,
  flex: new RegExp(String.raw`^(?:[01]|auto|none|[0-9] [0-9] (?:auto|${LENGTH}))$`),
  'align-items': /^(?:flex-start|center|flex-end|stretch)$/,
  'justify-content': /^(?:flex-start|center|flex-end|space-between)$/,
  gap: SPACING,
  'grid-template-columns': new RegExp(String.raw`^${TRACK}(?: ${TRACK}){0,3}$`),
  'list-style': /^(?:none|disc|decimal)$/,
  overflow: /^(?:hidden|visible)$/,
  'object-fit': /^(?:cover|contain)$/,
  'aspect-ratio': /^\d{1,2} ?\/ ?\d{1,2}$/,
  'box-sizing': /^(?:border-box|content-box)$/,
  // O tema da loja põe `nowrap` nas células de tabela: sem isto o texto estoura a largura (visto no Musclefy, 15/11/2026).
  'white-space': /^normal$/,
};
