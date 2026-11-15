/**
 * O texto de uma página, lugar por lugar. O Auditor lê a página como o cliente a lê: cada parágrafo, item de lista, pergunta,
 * célula e `alt`, com o lugar (`seção/tag[n]`) para citar na correção. Só leitura: nada aqui altera o HTML.
 */
import {
  defaultTreeAdapter,
  html as html5,
  parseFragment,
  type DefaultTreeAdapterTypes,
} from 'parse5';

type Element = DefaultTreeAdapterTypes.Element;
type ChildNode = DefaultTreeAdapterTypes.ChildNode;
type ParentNode = DefaultTreeAdapterTypes.ParentNode;

export interface TextRun {
  /** Onde está: `benefits/li[2]`, `proof/img[0]@alt`. */
  location: string;
  text: string;
}

/** Os elementos cujo texto é uma "linha" da página (o resto é só estrutura). */
const BLOCKS = new Set(['h2', 'h3', 'p', 'li', 'th', 'td', 'summary', 'figcaption', 'caption']);

const SECTION_OF_CLASS: Readonly<Record<string, string>> = {
  'hf-promise': 'promise',
  'hf-proof': 'proof',
  'hf-benefits': 'benefits',
  'hf-steps': 'steps',
  'hf-specs': 'specs',
  'hf-ship': 'ship',
  'hf-faq': 'faq',
  'hf-guarantee': 'guarantee',
};

const attr = (el: Element, name: string): string | undefined =>
  el.attrs.find((a) => a.name === name)?.value;

function textOf(node: ParentNode): string {
  let out = '';
  for (const child of node.childNodes) {
    if (child.nodeName === '#text') out += (child as DefaultTreeAdapterTypes.TextNode).value;
    else if ('childNodes' in child) out += ` ${textOf(child as ParentNode)} `;
  }
  return out.replace(/\s+/g, ' ').trim();
}

export function textRuns(input: string): TextRun[] {
  const context = defaultTreeAdapter.createElement('div', html5.NS.HTML, []);
  const root = parseFragment(context, input, {}) as unknown as ParentNode;
  const runs: TextRun[] = [];
  const counters = new Map<string, number>();
  const place = (section: string, tag: string): string => {
    const key = `${section}/${tag}`;
    const n = counters.get(key) ?? 0;
    counters.set(key, n + 1);
    return `${key}[${n}]`;
  };

  const visit = (nodes: readonly ChildNode[], section: string): void => {
    for (const node of nodes) {
      if (!('tagName' in node)) continue;
      const el = node as Element;
      const classes = (attr(el, 'class') ?? '').split(/\s+/);
      const known = classes.map((c) => SECTION_OF_CLASS[c]).find((s) => s !== undefined);
      const here = known ?? section;
      if (el.tagName === 'img') {
        const alt = (attr(el, 'alt') ?? '').trim();
        if (alt !== '') runs.push({ location: `${place(here, 'img')}@alt`, text: alt });
        continue;
      }
      if (BLOCKS.has(el.tagName)) {
        const text = textOf(el);
        if (text !== '') runs.push({ location: place(here, el.tagName), text });
        // Um <details> tem <summary> e <p> irmãos, cada um é uma linha; dentro de <li>/<td> não há blocos aninhados.
        continue;
      }
      visit(el.childNodes, here);
    }
  };
  visit(root.childNodes, 'page');
  return runs;
}

// --- Frases e palavras (ADR-060: a promessa em até 2 frases e 35 palavras; nenhum parágrafo com mais de 3 frases) ----------

/** Abreviações comuns em texto de produto: o ponto delas não fecha a frase. */
const ABBREVIATIONS: ReadonlySet<string> = new Set([
  'in',
  'ft',
  'oz',
  'lb',
  'lbs',
  'cm',
  'mm',
  'kg',
  'approx',
  'max',
  'min',
  'no',
  'vs',
  'etc',
  'e.g',
  'i.e',
  'u.s',
  'st',
  'dr',
  'mr',
  'mrs',
  'ms',
  'inc',
  'qty',
  'pcs',
  'dia',
]);

/** Quantas palavras o texto tem (um pedaço entre espaços com ao menos uma letra ou um dígito). */
export function wordCount(text: string): number {
  return text.split(/\s+/).filter((token) => /[\p{L}\p{N}]/u.test(token)).length;
}

/**
 * Quantas frases o texto tem. Fecha frase um `.`, `!` ou `?` seguido de espaço ou do fim. Não fecha: o ponto de um decimal
 * (`12.6`), o de uma abreviação conhecida no meio do texto (`4 in. wide`) e o que vem antes de letra minúscula. Um resto sem
 * pontuação no fim conta como frase. É uma contagem conservadora de formato, não uma análise da língua.
 */
export function sentenceCount(text: string): number {
  const clean = text.replace(/\s+/g, ' ').trim();
  if (clean === '') return 0;
  let count = 0;
  let last = 0;
  for (const match of clean.matchAll(/[.!?]+(?=["'”’)\]]*(?:\s|$))/g)) {
    const start = match.index;
    const end = start + match[0].length;
    const rest = clean.slice(end).replace(/^["'”’)\]]*\s*/, '');
    if (rest !== '' && match[0] === '.') {
      const word = /([\p{L}.]+)$/u.exec(clean.slice(0, start))?.[1]?.toLowerCase() ?? '';
      if (ABBREVIATIONS.has(word) || /^\p{Ll}/u.test(rest)) continue;
    }
    count += 1;
    last = end;
  }
  if (/[\p{L}\p{N}]/u.test(clean.slice(last))) count += 1;
  return count;
}
