/**
 * `validate_html` (IMPLEMENTATION.md §8.2 e §10.1, skill `pdp-assembly`): o sanitizador mais as regras do componente de
 * página. O A4 o roda em laço até passar; o A5 o roda de novo, independente. Cada problema tem um código estável, para o
 * agente se corrigir sozinho e o Auditor citar a regra.
 */
import {
  defaultTreeAdapter,
  html as html5,
  parseFragment,
  type DefaultTreeAdapterTypes,
} from 'parse5';
import { MAX_PAGE_BYTES } from './allowlist';
import { sanitizeHtml, type Removal } from './sanitize';
import { sentenceCount, wordCount } from './text';

type Element = DefaultTreeAdapterTypes.Element;
type ParentNode = DefaultTreeAdapterTypes.ParentNode;

export const PAGE_SECTION_CLASSES = {
  'hf-promise': 'promise',
  'hf-proof': 'visual_proof',
  'hf-benefits': 'benefits',
  'hf-steps': 'how_it_works',
  'hf-specs': 'specs',
  'hf-ship': 'shipping_returns',
  'hf-faq': 'faq',
  'hf-guarantee': 'guarantee',
} as const;
export type PageSectionName = (typeof PAGE_SECTION_CLASSES)[keyof typeof PAGE_SECTION_CLASSES];

/** A ordem dos componentes no celular, por nível de consciência (skill pdp-assembly). */
export const SECTION_ORDER_DEFAULT: readonly PageSectionName[] = [
  'promise',
  'visual_proof',
  'benefits',
  'how_it_works',
  'specs',
  'shipping_returns',
  'faq',
  'guarantee',
];
/** Produto conhecido: especificações e frete logo depois da promessa; a prova visual vem depois deles. */
export const SECTION_ORDER_PRODUCT_AWARE: readonly PageSectionName[] = [
  'promise',
  'specs',
  'shipping_returns',
  'visual_proof',
  'benefits',
  'how_it_works',
  'faq',
  'guarantee',
];
/** Sem estas seções a página não existe; as outras (prova visual, passos, garantia) dependem de haver o insumo. */
export const REQUIRED_SECTIONS: readonly PageSectionName[] = [
  'promise',
  'benefits',
  'specs',
  'shipping_returns',
  'faq',
];

export interface HtmlIssue {
  code: string;
  message: string;
}

export interface ValidateOptions {
  /** Teto em bytes (UTF-8). Padrão: 60 KB. */
  maxBytes?: number;
  /** Com consciência alta (`product_aware`, `most_aware`) a ordem das seções é a segunda. Sem informar, vale qualquer das duas. */
  awareness?: 'unaware' | 'problem_aware' | 'solution_aware' | 'product_aware' | 'most_aware';
  /** Repassado ao sanitizador (existe para o teste provar o caminho de desistência). */
  maxPasses?: number;
}

export interface ValidationReport {
  passed: boolean;
  /** O HTML limpo (o que de fato vai para a loja se o relatório passar). */
  html: string;
  bytes: number;
  sections: PageSectionName[];
  errors: HtmlIssue[];
  warnings: HtmlIssue[];
}

const BENEFITS = { min: 3, max: 6 };
const FAQ = { min: 3, max: 8 };
/** O texto da promessa (o subtítulo, abaixo do h2): o que é e por que importa, em até 2 frases e 35 palavras (ADR-060). */
export const PROMISE_LIMITS = { sentences: 2, words: 35 } as const;
/** Nenhum parágrafo da descrição passa disto: texto curto vence o bloco denso (ADR-060). */
export const PARAGRAPH_MAX_SENTENCES = 3;

function plainText(node: ParentNode): string {
  let out = '';
  for (const child of node.childNodes) {
    if (child.nodeName === '#text') out += (child as DefaultTreeAdapterTypes.TextNode).value;
    else if ('childNodes' in child) out += ` ${plainText(child as ParentNode)} `;
  }
  return out.replace(/\s+/g, ' ').trim();
}

function removalIssue(removal: Removal): HtmlIssue {
  switch (removal.kind) {
    case 'tag':
      return /^h[1456]$/.test(removal.name)
        ? {
            code: 'HEADING_LEVEL',
            message: `<${removal.name}> não é permitido: só h2 e h3 (o título do produto, h1, é do tema)`,
          }
        : {
            code: 'TAG_NOT_ALLOWED',
            message: `<${removal.name}> não é permitido${removal.dropped ? ' (removido com o conteúdo)' : ''}`,
          };
    case 'attribute':
      return {
        code: 'ATTRIBUTE_NOT_ALLOWED',
        message: `atributo ${removal.name} em <${removal.tag}> não é permitido`,
      };
    case 'class':
      return {
        code: 'CLASS_NOT_ALLOWED',
        message: `classe "${removal.token}" não é permitida: use só as classes hf-* dos componentes`,
      };
    case 'style':
      return {
        code: 'STYLE_NOT_ALLOWED',
        message: `a propriedade de estilo "${removal.property}" não é permitida`,
      };
    case 'url':
      return removal.attribute === 'src'
        ? {
            code: 'IMAGE_SRC_INVALID',
            message: 'imagem só de https://cdn.shopify.com (nunca invente uma URL)',
          }
        : { code: 'LINK_NOT_HTTPS', message: 'link só com https' };
    case 'depth':
      return { code: 'TOO_DEEP', message: 'aninhamento fundo demais' };
    case 'input':
      return { code: 'INPUT_TOO_LARGE', message: 'HTML grande demais para ser analisado' };
    case 'unstable':
      return {
        code: 'UNSTABLE',
        message: 'o HTML muda ao ser lido de novo (ambíguo); reescreva com marcação simples',
      };
  }
}

const tagOf = (node: DefaultTreeAdapterTypes.ChildNode): string | null =>
  'tagName' in node ? (node as Element).tagName : null;
const attr = (el: Element, name: string): string | undefined =>
  el.attrs.find((a) => a.name === name)?.value;

function walk(node: ParentNode, visit: (el: Element) => void): void {
  for (const child of node.childNodes) {
    if ('tagName' in child) {
      visit(child as Element);
      walk(child as Element, visit);
    }
  }
}

const descendants = (el: Element, tag: string): Element[] => {
  const found: Element[] = [];
  walk(el, (e) => {
    if (e.tagName === tag) found.push(e);
  });
  return found;
};

export function validateHtml(input: string, options: ValidateOptions = {}): ValidationReport {
  const limit = options.maxBytes ?? MAX_PAGE_BYTES;
  const errors: HtmlIssue[] = [];
  const warnings: HtmlIssue[] = [];
  const { html, removals } = sanitizeHtml(
    input,
    options.maxPasses === undefined ? {} : { maxPasses: options.maxPasses },
  );
  const bytes = new TextEncoder().encode(html).length;

  // O que o sanitizador teve de tirar é erro do agente: ele devia ter escrito só o que a lista permite.
  const seen = new Set<string>();
  for (const removal of removals) {
    const issue = removalIssue(removal);
    const key = `${issue.code}|${issue.message}`;
    if (!seen.has(key)) {
      seen.add(key);
      errors.push(issue);
    }
  }
  if (bytes > limit) {
    errors.push({ code: 'SIZE_OVER_LIMIT', message: `${bytes} bytes; o máximo é ${limit}` });
  }
  if (html.trim() === '') {
    errors.push({ code: 'EMPTY', message: 'a página não tem conteúdo' });
    return { passed: false, html, bytes, sections: [], errors, warnings };
  }

  const context = defaultTreeAdapter.createElement('div', html5.NS.HTML, []);
  const root = parseFragment(context, html, {}) as unknown as ParentNode;

  // --- Estrutura: só componentes hf-* no topo -----------------------------------------------------------
  const sections: PageSectionName[] = [];
  const outside: string[] = [];
  const sectionElements = new Map<PageSectionName, Element>();
  for (const child of root.childNodes) {
    if (child.nodeName === '#text') {
      if ((child as DefaultTreeAdapterTypes.TextNode).value.trim() !== '')
        outside.push('texto solto');
      continue;
    }
    const el = child as Element;
    const classes = (attr(el, 'class') ?? '').split(/\s+/);
    const known = Object.entries(PAGE_SECTION_CLASSES).find(([cls]) => classes.includes(cls));
    if (el.tagName === 'div' && known) {
      const name = known[1];
      if (sectionElements.has(name)) {
        errors.push({
          code: 'SECTION_DUPLICATED',
          message: `a seção ${name} aparece mais de uma vez`,
        });
      } else {
        sectionElements.set(name, el);
        sections.push(name);
      }
    } else {
      outside.push(`<${(child as Element).tagName}>`);
    }
  }
  if (outside.length > 0) {
    errors.push({
      code: 'CONTENT_OUTSIDE_SECTION',
      message: `conteúdo fora dos componentes (${[...new Set(outside)].join(', ')}): tudo vai dentro de uma div hf-*`,
    });
  }
  for (const required of REQUIRED_SECTIONS) {
    if (!sectionElements.has(required))
      errors.push({ code: 'SECTION_MISSING', message: `falta a seção ${required}` });
  }
  for (const optional of SECTION_ORDER_DEFAULT.filter((s) => !REQUIRED_SECTIONS.includes(s))) {
    if (!sectionElements.has(optional)) {
      warnings.push({ code: 'SECTION_OPTIONAL_MISSING', message: `não há a seção ${optional}` });
    }
  }

  // --- Ordem das seções (duas ordens canônicas) ---------------------------------------------------------
  const rank = (order: readonly PageSectionName[]) => sections.map((s) => order.indexOf(s));
  const ascending = (ranks: number[]) =>
    ranks.every((r, i) => i === 0 || (ranks[i - 1] as number) < r);
  const orders =
    options.awareness === 'product_aware' || options.awareness === 'most_aware'
      ? [SECTION_ORDER_PRODUCT_AWARE]
      : options.awareness
        ? [SECTION_ORDER_DEFAULT]
        : [SECTION_ORDER_DEFAULT, SECTION_ORDER_PRODUCT_AWARE];
  if (!orders.some((order) => ascending(rank(order)))) {
    errors.push({
      code: 'SECTIONS_ORDER',
      message: `ordem das seções fora do padrão do celular (esperado: ${orders[0]?.join(' → ')})`,
    });
  }

  // --- Regras dos componentes ---------------------------------------------------------------------------
  const promise = sectionElements.get('promise');
  if (promise && descendants(promise, 'h2').length !== 1) {
    errors.push({
      code: 'PROMISE_HEADING',
      message: 'a promessa tem exatamente um h2 (o título da página)',
    });
  }
  if (promise) {
    const text = descendants(promise, 'p').map(plainText).join(' ');
    const sentences = sentenceCount(text);
    const words = wordCount(text);
    if (sentences > PROMISE_LIMITS.sentences || words > PROMISE_LIMITS.words) {
      errors.push({
        code: 'PROMISE_TOO_LONG',
        message: `o texto da promessa tem ${sentences} frase(s) e ${words} palavra(s); o máximo é ${PROMISE_LIMITS.sentences} frases e ${PROMISE_LIMITS.words} palavras. O texto é do CopyDoc: não reescreva, relate`,
      });
    }
  }
  for (const [name, element] of sectionElements) {
    for (const p of descendants(element, 'p')) {
      const sentences = sentenceCount(plainText(p));
      if (sentences > PARAGRAPH_MAX_SENTENCES) {
        errors.push({
          code: 'PARAGRAPH_TOO_LONG',
          message: `um parágrafo de ${name} tem ${sentences} frases; o máximo é ${PARAGRAPH_MAX_SENTENCES}: divida em mais de um <p>, sem mudar as palavras`,
        });
      }
    }
  }
  const benefits = sectionElements.get('benefits');
  if (benefits) {
    const n = descendants(benefits, 'li').length;
    if (n < BENEFITS.min || n > BENEFITS.max) {
      errors.push({
        code: 'BENEFITS_COUNT',
        message: `${BENEFITS.min} a ${BENEFITS.max} benefícios (há ${n})`,
      });
    }
  }
  const faq = sectionElements.get('faq');
  if (faq) {
    const items = descendants(faq, 'details');
    if (items.length < FAQ.min || items.length > FAQ.max) {
      errors.push({
        code: 'FAQ_COUNT',
        message: `${FAQ.min} a ${FAQ.max} perguntas (há ${items.length})`,
      });
    }
    if (items.some((d) => descendants(d, 'summary').length !== 1)) {
      errors.push({
        code: 'FAQ_SUMMARY',
        message: 'cada pergunta é um <details> com um <summary>',
      });
    }
  }
  walk(root, (el) => {
    if (el.tagName === 'tr') {
      const cells = el.childNodes.filter((c) => tagOf(c) === 'th' || tagOf(c) === 'td').length;
      if (cells > 2)
        errors.push({
          code: 'TABLE_COLUMNS',
          message: 'tabela com mais de 2 colunas não cabe em 375 px',
        });
    }
    if (el.tagName === 'img') {
      if ((attr(el, 'alt') ?? '').trim() === '')
        errors.push({ code: 'IMAGE_ALT_MISSING', message: 'toda imagem precisa de alt' });
      if (!attr(el, 'width') || !attr(el, 'height')) {
        errors.push({
          code: 'IMAGE_SIZE_MISSING',
          message: 'imagem precisa de width e height (evita salto de layout)',
        });
      }
      if (attr(el, 'loading') !== 'lazy')
        errors.push({ code: 'IMAGE_NOT_LAZY', message: 'imagem com loading="lazy"' });
    }
  });

  // Mesmo erro repetido (dez imagens sem alt) aparece uma vez.
  const unique = (issues: HtmlIssue[]) => [
    ...new Map(issues.map((i) => [`${i.code}|${i.message}`, i])).values(),
  ];
  const finalErrors = unique(errors);
  return {
    passed: finalErrors.length === 0,
    html,
    bytes,
    sections,
    errors: finalErrors,
    warnings: unique(warnings),
  };
}
