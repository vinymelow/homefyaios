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

/**
 * Propriedades de `style` permitidas e o formato exato do valor. Sem `url()`, sem funções, sem `\`, sem `@`, sem
 * `position`/`z-index` (nada que sobreponha o tema da loja). É o que os componentes da skill `pdp-assembly` usam.
 */
export const ALLOWED_CSS: Readonly<Record<string, RegExp>> = {
  width: SIZE,
  height: SIZE,
  'max-width': MAX_SIZE,
  margin: MARGIN,
  padding: SPACING,
  'text-align': /^(?:left|right|center|justify)$/,
  'border-collapse': /^(?:collapse|separate)$/,
  'vertical-align': /^(?:top|middle|bottom|baseline)$/,
  'font-weight': /^(?:normal|bold|[1-9]00)$/,
  'font-style': /^(?:normal|italic)$/,
};
