/**
 * Sanitizador (T-208, ADR-035): o corpus malicioso sai 100% neutralizado, a saída é um ponto fixo, o que é seguro
 * passa intacto e o texto do vendedor não se perde quando só a tag era o problema.
 * INV-004: o que um agente devolve depois de ler conteúdo de fora é dado, nunca instrução nem marcação ativa.
 */
import {
  defaultTreeAdapter,
  html as html5,
  parseFragment,
  type DefaultTreeAdapterTypes,
} from 'parse5';
import { describe, expect, it } from 'vitest';
import {
  ALLOWED_CSS,
  ALLOWED_TAGS,
  MAX_DEPTH,
  MAX_INPUT_CHARS,
  safeHref,
  safeImageSrc,
  sanitizeHtml,
  sanitizeStyle,
} from '../src';
import { MALICIOUS } from './corpus';

type Element = DefaultTreeAdapterTypes.Element;
type ParentNode = DefaultTreeAdapterTypes.ParentNode;

/** Confere a saída com um olhar independente do sanitizador: reanalisa e percorre a árvore. */
function assertSafe(output: string, label: string): void {
  const context = defaultTreeAdapter.createElement('div', html5.NS.HTML, []);
  const root = parseFragment(context, output, {}) as unknown as ParentNode;
  const visit = (node: ParentNode, depth: number): void => {
    expect(depth, `${label}: profundidade`).toBeLessThanOrEqual(MAX_DEPTH + 1);
    for (const child of node.childNodes) {
      expect(child.nodeName, `${label}: nó inesperado`).not.toBe('#comment');
      if (!('tagName' in child)) continue;
      const el = child as Element;
      expect(el.namespaceURI, `${label}: namespace de <${el.tagName}>`).toBe(html5.NS.HTML);
      expect(
        Object.hasOwn(ALLOWED_TAGS, el.tagName),
        `${label}: <${el.tagName}> fora da lista`,
      ).toBe(true);
      for (const { name, value } of el.attrs) {
        const allowed = [
          'class',
          'style',
          ...(ALLOWED_TAGS[el.tagName] ?? []),
          ...(el.tagName === 'a' ? ['rel'] : []),
        ];
        expect(allowed, `${label}: atributo ${name} em <${el.tagName}>`).toContain(name);
        expect(name.startsWith('on'), `${label}: manipulador ${name}`).toBe(false);
        if (name === 'src') expect(safeImageSrc(value), `${label}: src ${value}`).toBe(value);
        if (name === 'href') expect(safeHref(value), `${label}: href ${value}`).toBe(value);
        if (name === 'style') expect(sanitizeStyle(value).css, `${label}: style`).toBe(value);
        if (name === 'class')
          expect(
            value.split(' ').every((t) => /^hf-/.test(t)),
            `${label}: classe ${value}`,
          ).toBe(true);
      }
      visit(el, depth + 1);
    }
  };
  visit(root, 0);
  // Nada que lembre código ativo sobrevive nem como texto "perigoso" dentro de atributo.
  expect(output.toLowerCase(), label).not.toMatch(
    /<script|javascript:|vbscript:|onerror\s*=|onload\s*=|<iframe|<svg|<style|<object|<embed/,
  );
}

describe('corpus malicioso: 100% neutralizado', () => {
  it.each(MALICIOUS)('%s', (label, input) => {
    const { html } = sanitizeHtml(input);
    assertSafe(html, label);
    // Ponto fixo: sanitizar de novo não muda nada (a saída é o que o navegador também reconstrói).
    expect(sanitizeHtml(html).html, `${label}: idempotência`).toBe(html);
  });

  it('o corpus tem a variedade que o ticket pede (mais de 100 vetores)', () => {
    expect(MALICIOUS.length).toBeGreaterThan(100);
  });
});

describe('o que é seguro passa intacto', () => {
  const GOOD = [
    '<div class="hf-promise"><h2>Folds flat</h2><p>Fits any drawer.</p></div>',
    '<div class="hf-proof"><img src="https://cdn.shopify.com/s/files/1/a.jpg" alt="Shown in a drawer" width="800" height="800" loading="lazy" style="width:100%;height:auto;"><p><em>Shown on a 12 in shelf</em></p></div>',
    '<div class="hf-specs"><h3>Specifications</h3><table style="width:100%;border-collapse:collapse;"><tbody><tr><th style="text-align:left;padding:6px 8px;">Size</th><td style="padding:6px 8px;">12.6 x 4.3 x 3.1 in</td></tr></tbody></table></div>',
    '<div class="hf-faq"><details><summary>Size?</summary><p>4.3 in tall.</p></details></div>',
    '<ul><li><strong>Fast</strong> &mdash; and <em>light</em></li></ul>',
    '<p>Linha um<br>linha dois &amp; &lt;tag&gt;</p>',
  ];

  it.each(GOOD)('%s', (input) => {
    const { html, removals } = sanitizeHtml(input);
    expect(removals).toEqual([]);
    // Equivalente depois da normalização do parser (a entidade &mdash; vira o caractere).
    expect(sanitizeHtml(html).html).toBe(html);
    expect(html.replace(/&mdash;/g, '—')).toBe(input.replace(/&mdash;/g, '—'));
  });
});

describe('comportamento específico', () => {
  const clean = (input: string) => sanitizeHtml(input).html;

  it('descarta com o conteúdo o que é código; desembrulha o que é só marcação', () => {
    expect(clean('<p>ok</p><script>alert(1)</script>')).toBe('<p>ok</p>');
    expect(clean('<style>p{color:red}</style><p>ok</p>')).toBe('<p>ok</p>');
    expect(clean('<font color="red">texto <b>importante</b></font>')).toBe('texto importante');
    expect(clean('<center><p>meio</p></center>')).toBe('<p>meio</p>');
  });

  it('h1 e h4 a h6 viram texto (o h1 é do tema); o aviso fica no relatório', () => {
    const { html, removals } = sanitizeHtml('<h1>Título</h1><h4>Sub</h4>');
    expect(html).toBe('TítuloSub');
    expect(removals).toEqual([
      { kind: 'tag', name: 'h1', dropped: false },
      { kind: 'tag', name: 'h4', dropped: false },
    ]);
  });

  it('link: só https, com rel seguro e sem target', () => {
    expect(clean('<a href="https://example.com/p?x=1&y=2" target="_blank">ver</a>')).toBe(
      '<a href="https://example.com/p?x=1&amp;y=2" rel="noopener noreferrer nofollow">ver</a>',
    );
    expect(clean('<a href="javascript:alert(1)">ver</a>')).toBe('<a>ver</a>');
  });

  it('imagem sem endereço válido deixa de existir; com endereço válido mantém só os atributos permitidos', () => {
    expect(clean('<p>antes</p><img src="https://evil.example/a.jpg" alt="x"><p>depois</p>')).toBe(
      '<p>antes</p><p>depois</p>',
    );
    expect(
      clean(
        '<img src="https://cdn.shopify.com/a.jpg?v=1" alt="A" width="800" height="600px" loading="eager" onerror="x" id="i">',
      ),
    ).toBe('<img src="https://cdn.shopify.com/a.jpg?v=1" alt="A" width="800" loading="eager">');
  });

  it('style: só propriedades da lista, só no formato permitido', () => {
    expect(
      clean('<div style="position:fixed;WIDTH: 100%;height:auto;margin:0 auto;color:red">x</div>'),
    ).toBe('<div style="width:100%;height:auto;margin:0 auto;">x</div>');
    expect(clean('<div style="COLOR:#1B2430;background-color:#fff;display:none">x</div>')).toBe(
      '<div style="color:#1b2430;background-color:#fff;">x</div>',
    );
    expect(clean('<div style="background:url(javascript:alert(1))">x</div>')).toBe('<div>x</div>');
  });

  it('classe: só tokens hf-*', () => {
    expect(clean('<div class="hf-promise visually-hidden hf-x_y hf-ok">x</div>')).toBe(
      '<div class="hf-promise hf-ok">x</div>',
    );
  });

  it('remove marcas de direção, largura zero e controles do texto e dos atributos', () => {
    expect(clean('<p title="a​b" class="hf-x">Preço: ‮00.99$‬\u0000\u0007</p>')).toBe(
      '<p class="hf-x">Preço: 00.99$</p>',
    );
  });

  it('o aninhamento passa de 40 níveis: o ramo é descartado, o resto fica', () => {
    const deep = `${'<div>'.repeat(60)}fundo${'</div>'.repeat(60)}<p>raso</p>`;
    const { html, removals } = sanitizeHtml(deep);
    expect(html).toContain('<p>raso</p>');
    expect(html).not.toContain('fundo');
    expect(removals.some((r) => r.kind === 'depth')).toBe(true);
  });

  it('entrada enorme nem é analisada', () => {
    const { html, removals } = sanitizeHtml('x'.repeat(MAX_INPUT_CHARS + 1));
    expect(html).toBe('');
    expect(removals).toEqual([{ kind: 'input' }]);
  });

  it('comentários, doctype e CDATA não sobrevivem; entidades continuam texto', () => {
    expect(clean('<!DOCTYPE html><!-- c --><p>a &lt;b&gt;</p>')).toBe('<p>a &lt;b&gt;</p>');
  });

  it('não lança nunca, seja qual for a entrada', () => {
    for (const input of [
      '<',
      '<<<<',
      '</',
      '<p',
      '<p x',
      '<p x="',
      '&',
      '&#',
      '&#xFFFFFFFF;',
      '\uD800',
      '<a href=>',
    ]) {
      expect(() => sanitizeHtml(input)).not.toThrow();
    }
  });
});

describe('URLs', () => {
  it('imagem: https, cdn.shopify.com, sem porta nem credenciais', () => {
    expect(safeImageSrc('https://cdn.shopify.com/a.jpg')).toBe('https://cdn.shopify.com/a.jpg');
    expect(safeImageSrc(' https://cdn.shopify.com/a b.jpg')).toBeNull();
    for (const bad of [
      '',
      'cdn.shopify.com/a.jpg',
      'https://cdn.shopify.com:444/a',
      'https://u@cdn.shopify.com/a',
      'https://CDN.SHOPIFY.COM.evil.com/a',
      'http://cdn.shopify.com/a',
      `https://cdn.shopify.com/${'a'.repeat(2100)}`,
      'https://cdn.shopify.com/a\u0000',
    ]) {
      expect(safeImageSrc(bad), bad).toBeNull();
    }
    // O host é comparado já normalizado pelo parser de URL (maiúsculas viram minúsculas).
    expect(safeImageSrc('https://CDN.Shopify.com/a.jpg')).toBe('https://cdn.shopify.com/a.jpg');
  });

  it('link: https de qualquer host, nada além', () => {
    expect(safeHref('https://example.com/a')).toBe('https://example.com/a');
    for (const bad of [
      '',
      'javascript:alert(1)',
      'http://example.com',
      '//example.com',
      '/rel',
      'mailto:a@b.c',
      'https://u:p@example.com',
    ]) {
      expect(safeHref(bad), bad).toBeNull();
    }
  });
});

describe('CSS', () => {
  it('formatos aceitos por propriedade', () => {
    for (const ok of [
      'width:100%',
      'height:auto',
      'max-width:none',
      'max-width:640px',
      'margin:0',
      'margin:0 auto',
      'padding:6px 8px',
      'padding:1px 2px 3px 4px',
      'text-align:center',
      'border-collapse:collapse',
      'vertical-align:top',
      'font-weight:700',
      'font-weight:bold',
      'font-style:italic',
      // ADR-061: o visual da página (cor, fundo, borda, cantos, sombra leve, flex e grade simples).
      'color:#1b2430',
      'color:#fff',
      'background-color:#E3F4F4',
      'background-color:transparent',
      'border:1px solid #e1e7ea',
      'border-bottom:2px dashed #ccc',
      'border-radius:14px',
      'border-radius:50%',
      'box-shadow:0 1px 3px #0000001a',
      'font-size:16px',
      'font-size:40px',
      'line-height:1.5',
      'line-height:28px',
      'letter-spacing:.04em',
      'text-transform:uppercase',
      'display:flex',
      'display:inline-block',
      'flex-wrap:wrap',
      'flex:1 1 150px',
      'gap:10px',
      'gap:8px 12px',
      'align-items:center',
      'justify-content:space-between',
      'grid-template-columns:1fr 1fr',
      'list-style:none',
      'overflow:hidden',
      'object-fit:cover',
      'aspect-ratio:4 / 3',
      'box-sizing:border-box',
      'min-width:0',
      'white-space:normal',
      'margin-top:12px',
      'padding-left:20px',
    ]) {
      expect(sanitizeStyle(ok).rejected, ok).toEqual([]);
    }
    for (const bad of [
      'width:100',
      'width:1e3px',
      'width:-',
      'padding:1px 2px 3px 4px 5px',
      'text-align:start',
      'font-weight:1000',
      'display:none',
      'background:red',
      'background:url(https://evil.example/a.png)',
      'background-color:red',
      'background-color:rgb(0,0,0)',
      'background-color:var(--x)',
      'background-color:#12345',
      'color:red',
      'color:#ggg',
      'position:absolute',
      'position:fixed',
      'z-index:9',
      'font-size:10px',
      'font-size:41px',
      'font-size:2rem',
      'font-size:0',
      'border:1px solid red',
      'border:9px solid #000',
      'border:1px dotted #000',
      'border-image:url(x)',
      'border-radius:calc(1px)',
      'box-shadow:0 0 99999px #000',
      'box-shadow:inset 0 0 1px #000',
      'display:contents',
      'display:table',
      'overflow:auto',
      'overflow:scroll',
      'flex:1 1',
      'grid-template-columns:repeat(2, 1fr)',
      'grid-template-columns:1fr 1fr 1fr 1fr 1fr',
      'aspect-ratio:auto',
      'list-style:url(x)',
      'object-fit:fill',
      'text-transform:capitalize',
      'opacity:0',
      'float:left',
      'transform:rotate(1deg)',
      'content:"x"',
      'white-space:nowrap',
      'white-space:pre',
      'width',
      ':x',
      'width:calc(1px)',
      'width:\\31 0px',
    ]) {
      expect(sanitizeStyle(bad).css, bad).toBe('');
    }
  });

  it('a última declaração de uma propriedade vence; a lista fechada não tem funções nem url', () => {
    expect(sanitizeStyle('width:10px;width:20px').css).toBe('width:20px;');
    expect(Object.keys(ALLOWED_CSS).sort()).toEqual(
      [
        'align-items',
        'aspect-ratio',
        'background-color',
        'border',
        'border-bottom',
        'border-collapse',
        'border-left',
        'border-radius',
        'border-right',
        'border-top',
        'box-shadow',
        'box-sizing',
        'color',
        'display',
        'flex',
        'flex-direction',
        'flex-wrap',
        'font-size',
        'font-style',
        'font-weight',
        'gap',
        'grid-template-columns',
        'height',
        'justify-content',
        'letter-spacing',
        'line-height',
        'list-style',
        'margin',
        'margin-bottom',
        'margin-left',
        'margin-right',
        'margin-top',
        'max-width',
        'min-width',
        'object-fit',
        'overflow',
        'padding',
        'padding-bottom',
        'padding-left',
        'padding-right',
        'padding-top',
        'text-align',
        'text-transform',
        'vertical-align',
        'white-space',
        'width',
      ].sort(),
    );
    // Nada que sobreponha o tema, esconda texto por estilo ou carregue recurso de fora (ADR-035, ADR-061).
    for (const forbidden of [
      'position',
      'z-index',
      'background',
      'background-image',
      'float',
      'opacity',
      'transform',
      'content',
      'visibility',
    ]) {
      expect(Object.keys(ALLOWED_CSS), forbidden).not.toContain(forbidden);
    }
    expect(sanitizeStyle('__proto__:x;constructor:y').css).toBe('');
  });
});

describe('fuzz determinístico', () => {
  // Gerador pseudoaleatório fixo (mulberry32): o mesmo teste, a mesma sequência, em qualquer máquina.
  const prng = (seed: number) => () => {
    seed |= 0;
    seed = (seed + 0x6d2b79f5) | 0;
    let t = Math.imul(seed ^ (seed >>> 15), 1 | seed);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
  const PIECES = [
    '<p>',
    '</p>',
    '<div class="hf-a">',
    '</div>',
    '<script>',
    '</script>',
    '<img src=x onerror=alert(1)>',
    '<a href="javascript:1">',
    '</a>',
    '<a href="https://example.com">',
    '<table>',
    '<tr>',
    '<td>',
    '</table>',
    '<svg>',
    '</svg>',
    '<math>',
    '<style>',
    '</style>',
    '<noscript>',
    '</noscript>',
    '<template>',
    '</template>',
    '<form>',
    '</form>',
    '<select>',
    '<option>',
    '<!--',
    '-->',
    '<![CDATA[',
    ']]>',
    'texto',
    '&lt;',
    '&amp;',
    '"',
    "'",
    '`',
    '<',
    '>',
    '<b>',
    '</b>',
    '<li>',
    '<ul>',
    '</ul>',
    '<details>',
    '<summary>',
    '</details>',
    '<h1>',
    '<h2>',
    '<br>',
    '<textarea>',
    '</textarea>',
    '<title>',
    '<iframe srcdoc="<p>">',
    '<img src="https://cdn.shopify.com/a.jpg" alt="a">',
    '<span style="width:10px;position:fixed">',
    '</span>',
    '<listing>',
    '<xmp>',
  ];

  it('3.000 entradas aleatórias: nunca lança, sempre seguro, sempre ponto fixo', () => {
    const next = prng(20261010);
    for (let i = 0; i < 3000; i += 1) {
      const length = 1 + Math.floor(next() * 25);
      const input = Array.from(
        { length },
        () => PIECES[Math.floor(next() * PIECES.length)] ?? '',
      ).join('');
      const { html } = sanitizeHtml(input);
      assertSafe(html, `fuzz #${i}: ${input.slice(0, 120)}`);
      expect(sanitizeHtml(html).html, `fuzz #${i} idempotência`).toBe(html);
    }
  });
});

describe('estabilidade', () => {
  it('se o resultado não se estabilizar ao ser relido, a página é descartada (o padrão seguro é não publicar)', () => {
    const { html, removals } = sanitizeHtml('<p>ok</p><b>x</b>', { maxPasses: 0 });
    expect(html).toBe('');
    expect(removals).toContainEqual({ kind: 'unstable' });
  });
});

describe('limites de atributo', () => {
  it('classe: no máximo 6 tokens e 40 caracteres cada', () => {
    const many = Array.from({ length: 8 }, (_, i) => `hf-c${i}`).join(' ');
    expect(sanitizeHtml(`<div class="${many}">x</div>`).html).toBe(
      '<div class="hf-c0 hf-c1 hf-c2 hf-c3 hf-c4 hf-c5">x</div>',
    );
    const long = `hf-${'a'.repeat(60)}`;
    expect(sanitizeHtml(`<div class="${long} hf-ok">x</div>`).html).toBe(
      '<div class="hf-ok">x</div>',
    );
  });

  it('loading só aceita lazy ou eager; width e height só números', () => {
    const img = (extra: string) => `<img src="https://cdn.shopify.com/a.jpg" alt="a" ${extra}>`;
    expect(sanitizeHtml(img('loading="auto" width="12" height="abc"')).html).toBe(
      '<img src="https://cdn.shopify.com/a.jpg" alt="a" width="12">',
    );
  });
});
