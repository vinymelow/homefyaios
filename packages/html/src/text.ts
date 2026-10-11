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
