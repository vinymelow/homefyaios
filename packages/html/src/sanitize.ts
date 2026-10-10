/**
 * Sanitizador por lista fechada (ADR-035): analisar com o parse5 (o algoritmo dos navegadores), reconstruir só o que a lista
 * permite, serializar. Nenhuma expressão regular toca marcação. Para não depender de a serialização reanalisar igual (a
 * origem das falhas de "mutation XSS"), o resultado é um PONTO FIXO: sanitizar a saída devolve a mesma saída.
 */
import {
  defaultTreeAdapter,
  html as html5,
  parseFragment,
  serialize,
  type DefaultTreeAdapterTypes,
} from 'parse5';
import {
  ALLOWED_TAGS,
  CLASS_TOKEN,
  DIMENSION,
  DROP_WITH_CONTENT,
  LOADING_VALUES,
  MAX_ALT_LENGTH,
  MAX_CLASS_TOKENS,
  MAX_DEPTH,
  MAX_INPUT_CHARS,
  VOID_TAGS,
} from './allowlist';
import { sanitizeStyle } from './css';
import { safeHref, safeImageSrc } from './url';

type ParentNode = DefaultTreeAdapterTypes.ParentNode;
type Element = DefaultTreeAdapterTypes.Element;

/** O que o sanitizador tirou, para o `validate_html` explicar ao agente o que corrigir. */
export type Removal =
  | { kind: 'tag'; name: string; dropped: boolean }
  | { kind: 'attribute'; tag: string; name: string }
  | { kind: 'class'; token: string }
  | { kind: 'style'; property: string }
  | { kind: 'url'; tag: string; attribute: 'src' | 'href'; value: string }
  | { kind: 'depth' }
  | { kind: 'input' }
  | { kind: 'unstable' };

export interface SanitizeResult {
  html: string;
  removals: Removal[];
}

/**
 * Marcas de direção e de largura zero: servem para disfarçar texto (ex.: inverter um preço), nunca para vender. Montado
 * a partir dos códigos para o arquivo não conter nenhum caractere invisível.
 */
const INVISIBLE_RANGES: readonly (readonly [number, number])[] = [
  [0x200b, 0x200f],
  [0x202a, 0x202e],
  [0x2060, 0x2064],
  [0x2066, 0x2069],
  [0xfeff, 0xfeff],
  [0x0000, 0x0000],
];
const escape = (codePoint: number): string => `\\u${codePoint.toString(16).padStart(4, '0')}`;
const INVISIBLE = new RegExp(
  `[${INVISIBLE_RANGES.map(([a, b]) => (a === b ? escape(a) : `${escape(a)}-${escape(b)}`)).join('')}]`,
  'g',
);
// eslint-disable-next-line no-control-regex
const CONTROL = /[\u0001-\u0008\u000b\u000c\u000e-\u001f\u007f-\u009f]/g;

const cleanText = (text: string): string => text.replace(INVISIBLE, '').replace(CONTROL, '');

interface Pass {
  removals: Removal[];
}

function copyAttributes(
  source: Element,
  tag: string,
  pass: Pass,
): { name: string; value: string }[] {
  const allowed = ALLOWED_TAGS[tag] ?? [];
  const out = new Map<string, string>();
  for (const { name, value: rawValue } of source.attrs) {
    const value = cleanText(rawValue);
    if (name === 'class') {
      const tokens = value.split(/\s+/).filter(Boolean);
      const kept: string[] = [];
      for (const token of tokens) {
        if (CLASS_TOKEN.test(token) && token.length <= 40 && kept.length < MAX_CLASS_TOKENS)
          kept.push(token);
        else pass.removals.push({ kind: 'class', token: token.slice(0, 60) });
      }
      if (kept.length > 0) out.set('class', [...new Set(kept)].join(' '));
    } else if (name === 'style') {
      const { css, rejected } = sanitizeStyle(value);
      for (const property of rejected) pass.removals.push({ kind: 'style', property });
      if (css !== '') out.set('style', css);
    } else if (!allowed.includes(name)) {
      pass.removals.push({ kind: 'attribute', tag, name: name.slice(0, 40) });
    } else if (name === 'src') {
      const src = safeImageSrc(value);
      if (src === null)
        pass.removals.push({ kind: 'url', tag, attribute: 'src', value: value.slice(0, 120) });
      else out.set('src', src);
    } else if (name === 'href') {
      const href = safeHref(value);
      if (href === null)
        pass.removals.push({ kind: 'url', tag, attribute: 'href', value: value.slice(0, 120) });
      else out.set('href', href);
    } else if (name === 'loading') {
      if (LOADING_VALUES.has(value.toLowerCase())) out.set('loading', value.toLowerCase());
      else pass.removals.push({ kind: 'attribute', tag, name });
    } else if (name === 'width' || name === 'height') {
      if (DIMENSION.test(value)) out.set(name, value);
      else pass.removals.push({ kind: 'attribute', tag, name });
    } else if (name === 'alt') {
      out.set('alt', value.slice(0, MAX_ALT_LENGTH));
    }
  }
  // Link externo nunca leva o `window.opener` junto.
  if (tag === 'a' && out.has('href')) out.set('rel', 'noopener noreferrer nofollow');
  return [...out].map(([name, value]) => ({ name, value }));
}

function build(source: ParentNode, target: ParentNode, depth: number, pass: Pass): void {
  for (const child of source.childNodes) {
    if (child.nodeName === '#text') {
      const value = cleanText((child as DefaultTreeAdapterTypes.TextNode).value);
      if (value !== '') defaultTreeAdapter.insertText(target, value);
      continue;
    }
    if (child.nodeName === '#comment' || child.nodeName === '#documentType') continue;

    const element = child as Element;
    const tag = element.tagName.toLowerCase();
    const isHtml = element.namespaceURI === html5.NS.HTML;

    if (!isHtml || DROP_WITH_CONTENT.has(tag)) {
      pass.removals.push({ kind: 'tag', name: tag, dropped: true });
      continue;
    }
    if (!Object.hasOwn(ALLOWED_TAGS, tag)) {
      // Desembrulha: a tag some, o que está dentro continua sendo analisado.
      pass.removals.push({ kind: 'tag', name: tag, dropped: false });
      build(element, target, depth, pass);
      continue;
    }
    if (depth >= MAX_DEPTH) {
      pass.removals.push({ kind: 'depth' });
      continue;
    }

    const attrs = copyAttributes(element, tag, pass);
    if (tag === 'img' && !attrs.some((a) => a.name === 'src')) continue; // imagem sem endereço válido não existe
    const copy = defaultTreeAdapter.createElement(tag, html5.NS.HTML, attrs);
    defaultTreeAdapter.appendChild(target, copy);
    if (!VOID_TAGS.has(tag)) build(element, copy, depth + 1, pass);
  }
}

function onePass(input: string, removals: Removal[]): string {
  const context = defaultTreeAdapter.createElement('div', html5.NS.HTML, []);
  const parsed = parseFragment(context, input, {});
  const fragment = defaultTreeAdapter.createDocumentFragment();
  build(parsed as unknown as ParentNode, fragment as unknown as ParentNode, 0, { removals });
  return serialize(fragment);
}

const MAX_PASSES = 4;

export interface SanitizeOptions {
  /** Quantas releituras do resultado antes de desistir. Existe para o teste provar o caminho de desistência. */
  maxPasses?: number;
}

/**
 * Sanitiza o HTML da página. Nunca lança por conteúdo: entrada ruim vira saída segura (possivelmente vazia). O resultado
 * é idempotente: `sanitizeHtml(sanitizeHtml(x).html).html` é igual a `sanitizeHtml(x).html`. Se o resultado não se
 * estabilizar ao ser relido (a marca de uma entrada feita para confundir o analisador), a página é descartada: o padrão
 * seguro é não publicar (INV-011).
 */
export function sanitizeHtml(input: string, options: SanitizeOptions = {}): SanitizeResult {
  if (input.length > MAX_INPUT_CHARS) return { html: '', removals: [{ kind: 'input' }] };
  const removals: Removal[] = [];
  let current = onePass(input, removals);
  for (let i = 0; i < (options.maxPasses ?? MAX_PASSES); i += 1) {
    const next = onePass(current, []); // o que a releitura tira é consequência da primeira: não se registra de novo
    if (next === current) return { html: current, removals };
    current = next;
  }
  removals.push({ kind: 'unstable' });
  return { html: '', removals };
}
