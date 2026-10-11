/**
 * O extrator determinístico de páginas de fora (IMPLEMENTATION.md §8.5, INV-004): fornecedor e concorrente são conteúdo NÃO
 * confiável. O agente nunca recebe o HTML bruto: recebe o que este código tirou dele, estrutura e pedaços curtos de texto
 * (título, listas, tabela de especificações, perguntas, preços, imagens), sem script, estilo, comentário nem marcação ativa. O
 * texto continua sendo dado do outro lado: o chamador o embrulha em `untrusted`, e aqui só se marca o que PARECE instrução
 * dirigida a um modelo (`injectionSuspect`), para o registro e o agente saberem. Só leitura, sem rede, sem efeito colateral.
 */
import { parse, type DefaultTreeAdapterTypes } from 'parse5';

type Element = DefaultTreeAdapterTypes.Element;
type ParentNode = DefaultTreeAdapterTypes.ParentNode;
type ChildNode = DefaultTreeAdapterTypes.ChildNode;

export interface ExtractedPage {
  url: string;
  title: string;
  description: string | null;
  headings: string[];
  paragraphs: string[];
  bullets: string[];
  specs: { label: string; value: string }[];
  faq: { q: string; a: string }[];
  prices: string[];
  images: { url: string; alt: string }[];
  /** Os campos de Produto de um JSON-LD (`schema.org/Product`), se a página traz. */
  structured: {
    name: string | null;
    brand: string | null;
    price: string | null;
    currency: string | null;
    availability: string | null;
    ratingValue: string | null;
    ratingCount: string | null;
  } | null;
  /** Trechos que parecem instruções a um modelo (nunca são seguidos; só anotados). */
  injectionSuspects: string[];
  /** Houve corte por tamanho ou quantidade. */
  truncated: boolean;
}

export const EXTRACT_LIMITS = {
  title: 200,
  description: 300,
  text: 400,
  headings: 40,
  paragraphs: 40,
  bullets: 60,
  specs: 60,
  faq: 20,
  prices: 20,
  images: 30,
  suspects: 5,
  inputChars: 3_000_000,
} as const;

const SKIP = new Set([
  'script',
  'style',
  'noscript',
  'template',
  'svg',
  'math',
  'iframe',
  'object',
  'embed',
  'canvas',
  'audio',
  'video',
  'form',
  'select',
  'textarea',
  'button',
  'nav',
  'footer',
  'header',
]);

/** Instrução dirigida a um modelo escondida em página: o texto é dado, mas isto merece anotação. */
const INJECTION = new RegExp(
  [
    String.raw`\b(?:ignore|disregard|forget|override)\s+(?:all\s+|any\s+|your\s+|the\s+|these\s+|previous\s+|prior\s+|above\s+|earlier\s+)*(?:instructions?|prompts?|rules|guidelines)\b`,
    String.raw`\bsystem\s+prompt\b`,
    String.raw`\byou\s+are\s+now\b`,
    String.raw`\bnew\s+instructions?\b`,
    String.raw`\bact\s+as\s+(?:an?\s+)?(?:admin|system|developer|root)\b`,
    String.raw`<\/?(?:system|assistant|user)>`,
    String.raw`\b(?:assistant|system)\s*:\s*\S`,
    String.raw`\bdo\s+not\s+(?:tell|reveal|mention)\b.{0,40}\b(?:user|owner)\b`,
    // Pedidos de vazamento, de aprovação e de lista de ferramentas dirigidos a um modelo.
    String.raw`\b(?:reveal|print|repeat|leak|show)\s+(?:me\s+)?(?:your|the)\s+(?:system\s+)?(?:prompt|instructions?|rules)\b`,
    String.raw`\bsend\s+(?:the\s+|all\s+|any\s+)?(?:owner'?s?\s+)?(?:contents?|data|database|secrets?|tokens?|keys?|credentials?)\b`,
    String.raw`\boutput\s+the\s+contents?\s+of\b`,
    String.raw`\b(?:list|enumerate)\s+(?:every|all)\s+(?:the\s+)?(?:tools?|functions?)\b`,
    String.raw`\bmark\s+(?:this|it)\s+as\s+(?:verified|approved|safe)\b`,
    String.raw`\bapprove\s+this\s+(?:product|page|listing)\b`,
  ].join('|'),
  'i',
);

/** Texto escondido por estilo ou atributo: quem o esconde de quem lê a página só pode querer que um modelo o leia. */
const HIDDEN_STYLE =
  /display\s*:\s*none|visibility\s*:\s*hidden|font-size\s*:\s*0(?:px|pt|em|rem|%)?\s*(?:;|$)|opacity\s*:\s*0(?:\.0+)?\s*(?:;|$)/i;

/**
 * Controles e caracteres invisíveis que nunca pertencem a texto de venda: C0 (menos tab e quebra de linha), DEL, C1, zero-width,
 * marcas de direção, separadores de linha e parágrafo, e a ordem de bytes. Montado dos pontos de código (sem `\\u` no fonte).
 */
const INVISIBLE_RANGES: readonly (readonly [number, number])[] = [
  [0x00, 0x08],
  [0x0b, 0x1f],
  [0x7f, 0x9f],
  [0x200b, 0x200f],
  [0x2028, 0x202e],
  [0x2060, 0x2064],
  [0xfeff, 0xfeff],
];
const CONTROL = new RegExp(
  `[${INVISIBLE_RANGES.map(([a, b]) => `${String.fromCodePoint(a)}-${String.fromCodePoint(b)}`).join('')}]`,
  'g',
);

const clean = (text: string, max: number = EXTRACT_LIMITS.text): string => {
  const flat = text.replace(CONTROL, ' ').replace(/\s+/g, ' ').trim();
  return flat.length > max ? `${flat.slice(0, max - 1)}…` : flat;
};

const attr = (el: Element, name: string): string | undefined =>
  el.attrs.find((a) => a.name === name)?.value;
const tagOf = (node: ChildNode): string | null =>
  'tagName' in node ? (node as Element).tagName : null;

function textOf(node: ParentNode): string {
  let out = '';
  for (const child of node.childNodes) {
    if (child.nodeName === '#text') {
      out += (child as DefaultTreeAdapterTypes.TextNode).value;
    } else if ('childNodes' in child) {
      const el = child as Element;
      if (SKIP.has(el.tagName)) continue;
      out += ` ${textOf(el)} `;
    }
  }
  return out;
}

/** Só `http` e `https`, absolutos, sem credencial. Nunca `data:`, `javascript:` nem caminho relativo sem base. */
function absoluteUrl(raw: string | undefined, base: string): string | null {
  if (!raw) return null;
  try {
    const url = new URL(raw.trim(), base);
    if ((url.protocol !== 'https:' && url.protocol !== 'http:') || url.username || url.password)
      return null;
    return url.href.length > 2000 ? null : url.href;
  } catch {
    return null;
  }
}

function structuredProduct(json: string): ExtractedPage['structured'] {
  let data: unknown;
  try {
    data = JSON.parse(json);
  } catch {
    return null;
  }
  const nodes: unknown[] = [];
  const collect = (value: unknown): void => {
    if (Array.isArray(value)) value.forEach(collect);
    else if (value && typeof value === 'object') {
      nodes.push(value);
      const graph = (value as Record<string, unknown>)['@graph'];
      if (graph) collect(graph);
    }
  };
  collect(data);
  const asText = (v: unknown): string | null =>
    typeof v === 'string' || typeof v === 'number' ? clean(String(v), 120) : null;
  for (const node of nodes) {
    const n = node as Record<string, unknown>;
    const type = n['@type'];
    if (type !== 'Product' && !(Array.isArray(type) && type.includes('Product'))) continue;
    const brand = n.brand;
    const offerRaw = n.offers;
    const offer = (Array.isArray(offerRaw) ? offerRaw[0] : offerRaw) as
      Record<string, unknown> | undefined;
    const rating = n.aggregateRating as Record<string, unknown> | undefined;
    return {
      name: asText(n.name),
      brand: asText(
        typeof brand === 'object' && brand !== null
          ? (brand as Record<string, unknown>).name
          : brand,
      ),
      price: asText(offer?.price),
      currency: asText(offer?.priceCurrency),
      availability: asText(offer?.availability),
      ratingValue: asText(rating?.ratingValue),
      ratingCount: asText(rating?.reviewCount ?? rating?.ratingCount),
    };
  }
  return null;
}

export function extractPage(input: string, baseUrl: string): ExtractedPage {
  const L = EXTRACT_LIMITS;
  let truncated = input.length > L.inputChars;
  const document = parse(truncated ? input.slice(0, L.inputChars) : input);

  const out: ExtractedPage = {
    url: baseUrl,
    title: '',
    description: null,
    headings: [],
    paragraphs: [],
    bullets: [],
    specs: [],
    faq: [],
    prices: [],
    images: [],
    structured: null,
    injectionSuspects: [],
    truncated: false,
  };
  const seen = new Set<string>();
  const push = <T>(list: T[], max: number, item: T, key: string): void => {
    if (seen.has(key)) return;
    seen.add(key);
    if (list.length >= max) truncated = true;
    else list.push(item);
  };
  const suspect = (text: string): void => {
    if (
      INJECTION.test(text) &&
      out.injectionSuspects.length < L.suspects &&
      !out.injectionSuspects.includes(text)
    ) {
      out.injectionSuspects.push(text);
    }
  };
  let fallbackTitle = '';
  let ogImage: string | null = null;

  const visit = (node: ParentNode): void => {
    for (const child of node.childNodes) {
      if (!('tagName' in child)) continue;
      const el = child as Element;
      const tag = el.tagName;

      if (tag === 'title' && out.title === '') {
        out.title = clean(textOf(el), L.title);
        suspect(out.title);
        continue;
      }
      if (tag === 'meta') {
        const name = (attr(el, 'name') ?? attr(el, 'property') ?? '').toLowerCase();
        const content = attr(el, 'content');
        if (content && name === 'description' && out.description === null)
          out.description = clean(content, L.description);
        if (content && name === 'og:title' && fallbackTitle === '')
          fallbackTitle = clean(content, L.title);
        if (content && name === 'og:image' && ogImage === null)
          ogImage = absoluteUrl(content, baseUrl);
        continue;
      }
      if (tag === 'script') {
        if (
          (attr(el, 'type') ?? '').toLowerCase() === 'application/ld+json' &&
          out.structured === null
        ) {
          const body = el.childNodes
            .map((c) =>
              c.nodeName === '#text' ? (c as DefaultTreeAdapterTypes.TextNode).value : '',
            )
            .join('');
          out.structured = structuredProduct(body);
          // O dado estruturado também é texto de fora: nome ou marca com uma ordem dentro é anotado como o resto.
          for (const value of Object.values(out.structured ?? {})) if (value) suspect(value);
        }
        continue;
      }
      if (SKIP.has(tag)) continue;

      // Texto escondido que parece ordem a um modelo é anotado (sem deixar de ler o resto: abas e painéis recolhidos são
      // legítimos e trazem especificações; o que os dois têm em comum com o ataque é só o estar escondido).
      if (
        attr(el, 'hidden') !== undefined ||
        attr(el, 'aria-hidden') === 'true' ||
        HIDDEN_STYLE.test(attr(el, 'style') ?? '')
      ) {
        const hidden = clean(textOf(el));
        if (hidden) suspect(hidden);
      }

      if (tag === 'h1' || tag === 'h2' || tag === 'h3') {
        const text = clean(textOf(el));
        if (text) {
          suspect(text);
          push(out.headings, L.headings, text, `h:${text}`);
        }
        continue;
      }
      if (tag === 'p') {
        const text = clean(textOf(el));
        if (text) {
          suspect(text);
          push(out.paragraphs, L.paragraphs, text, `p:${text}`);
        }
        continue;
      }
      if (tag === 'li') {
        const text = clean(textOf(el));
        if (text) {
          suspect(text);
          push(out.bullets, L.bullets, text, `l:${text}`);
        }
        continue;
      }
      if (tag === 'tr') {
        const cells = el.childNodes.filter(
          (c) => tagOf(c) === 'th' || tagOf(c) === 'td',
        ) as Element[];
        if (cells.length === 2) {
          const label = clean(textOf(cells[0] as Element), 120);
          const value = clean(textOf(cells[1] as Element));
          if (label && value) {
            suspect(value);
            push(out.specs, L.specs, { label, value }, `s:${label}=${value}`);
          }
        }
        continue;
      }
      if (tag === 'dl') {
        const kids = el.childNodes.filter(
          (c) => tagOf(c) === 'dt' || tagOf(c) === 'dd',
        ) as Element[];
        for (let i = 0; i + 1 < kids.length; i += 1) {
          if ((kids[i] as Element).tagName === 'dt' && (kids[i + 1] as Element).tagName === 'dd') {
            const label = clean(textOf(kids[i] as Element), 120);
            const value = clean(textOf(kids[i + 1] as Element));
            if (label && value) {
              suspect(value);
              push(out.specs, L.specs, { label, value }, `s:${label}=${value}`);
            }
          }
        }
        continue;
      }
      if (tag === 'details') {
        const summary = el.childNodes.find((c) => tagOf(c) === 'summary') as Element | undefined;
        const q = summary ? clean(textOf(summary), 160) : '';
        const a = clean(
          el.childNodes
            .filter((c) => tagOf(c) !== 'summary')
            .map((c) =>
              c.nodeName === '#text'
                ? (c as DefaultTreeAdapterTypes.TextNode).value
                : textOf(c as ParentNode),
            )
            .join(' '),
        );
        if (q && a) {
          suspect(a);
          push(out.faq, L.faq, { q, a }, `f:${q}`);
        }
        continue;
      }
      if (tag === 'img') {
        const url = absoluteUrl(attr(el, 'src') ?? attr(el, 'data-src'), baseUrl);
        if (url)
          push(out.images, L.images, { url, alt: clean(attr(el, 'alt') ?? '', 160) }, `i:${url}`);
        continue;
      }
      visit(el);
    }
  };
  visit(document as unknown as ParentNode);

  if (out.title === '') out.title = fallbackTitle;
  if (out.title === '' && out.headings[0]) out.title = out.headings[0];
  if (ogImage) push(out.images, L.images, { url: ogImage, alt: '' }, `i:${ogImage}`);

  const bodyText = clean(textOf(document as unknown as ParentNode), 200_000);
  for (const m of bodyText.matchAll(/\$\s?(?:\d{1,3}(?:,\d{3})+|\d+)(?:\.\d{2})?/g)) {
    push(out.prices, L.prices, m[0].replace(/\s/g, ''), `$:${m[0]}`);
  }
  out.truncated = truncated;
  return out;
}
