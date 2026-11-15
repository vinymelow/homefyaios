/**
 * validate_html (T-208, T-209): as regras dos componentes da skill `pdp-assembly`, com código estável por problema.
 * "HTML de 10 casos passa sem perdas": páginas montadas com os componentes passam e voltam idênticas.
 */
import { describe, expect, it } from 'vitest';
import {
  MAX_PAGE_BYTES,
  REQUIRED_SECTIONS,
  SECTION_ORDER_DEFAULT,
  SECTION_ORDER_PRODUCT_AWARE,
  sanitizeHtml,
  validateHtml,
  type PageSectionName,
} from '../src';

const IMG = (alt = 'Shown on a 12 in shelf') =>
  `<img src="https://cdn.shopify.com/s/files/1/0001/a.jpg" alt="${alt}" width="800" height="800" loading="lazy" style="width:100%;height:auto;">`;

const SECTIONS: Record<PageSectionName, string> = {
  promise:
    '<div class="hf-promise"><h2>Folds flat. Fits any drawer.</h2><p>A colander that collapses to 2 inches.</p></div>',
  visual_proof: `<div class="hf-proof">${IMG()}<p><em>Shown on a 12 in deep shelf</em></p></div>`,
  benefits:
    '<div class="hf-benefits"><h3>Why you will like it</h3><ul><li><strong>Saves space</strong> — folds to 2 in</li><li><strong>Heat safe</strong> — rated to 450 F</li><li><strong>Easy clean</strong> — dishwasher safe</li></ul></div>',
  how_it_works:
    '<div class="hf-steps"><h3>How it works</h3><ol><li>Pull the rim</li><li>Rinse</li><li>Fold</li></ol></div>',
  specs:
    '<div class="hf-specs"><h3>Specifications</h3><table style="width:100%;border-collapse:collapse;"><tbody><tr><th style="text-align:left;padding:6px 8px;">Size</th><td style="padding:6px 8px;">12.6 x 4.3 x 3.1 in (32 x 11 x 8 cm)</td></tr></tbody></table></div>',
  shipping_returns:
    '<div class="hf-ship"><h3>Shipping and returns</h3><p>Ships in 8 to 15 business days.</p><p>30-day returns.</p></div>',
  faq: '<div class="hf-faq"><h3>Questions</h3><details><summary>Size?</summary><p>4.3 in tall.</p></details><details><summary>Material?</summary><p>Silicone.</p></details><details><summary>Returns?</summary><p>30 days.</p></details></div>',
  guarantee: '<div class="hf-guarantee"><h3>Our promise</h3><p>30-day money back.</p></div>',
};
const page = (
  order: readonly PageSectionName[] = SECTION_ORDER_DEFAULT,
  skip: PageSectionName[] = [],
) =>
  order
    .filter((s) => !skip.includes(s))
    .map((s) => SECTIONS[s])
    .join('');

const codes = (html: string, options?: Parameters<typeof validateHtml>[1]) =>
  validateHtml(html, options).errors.map((e) => e.code);

describe('páginas montadas com os componentes passam, sem perdas', () => {
  const CASES: [string, string][] = [
    ['completa, ordem padrão', page()],
    ['sem garantia (a marca não tem uma)', page(SECTION_ORDER_DEFAULT, ['guarantee'])],
    ['sem passos (produto sem processo de uso)', page(SECTION_ORDER_DEFAULT, ['how_it_works'])],
    ['sem prova visual (vai para missing_assets)', page(SECTION_ORDER_DEFAULT, ['visual_proof'])],
    [
      'mínima: só as obrigatórias',
      page(SECTION_ORDER_DEFAULT, ['visual_proof', 'how_it_works', 'guarantee']),
    ],
    [
      'consciência alta: especificações e frete logo depois da promessa',
      page(SECTION_ORDER_PRODUCT_AWARE),
    ],
    [
      'com seis benefícios',
      page().replace(
        '<li><strong>Easy clean</strong> — dishwasher safe</li>',
        '<li>a</li>'.repeat(4),
      ),
    ],
    [
      'com oito perguntas',
      page().replace(
        '</details></div>',
        '</details>'.concat('<details><summary>q</summary><p>a</p></details>'.repeat(5), '</div>'),
      ),
    ],
    ['com mais de uma imagem', page().replace('</div>', `${IMG('Outra vista')}</div>`)],
    [
      'com link https',
      page().replace(
        '<p>30-day returns.</p>',
        '<p>Read the <a href="https://homefy.example/returns">returns policy</a>.</p>',
      ),
    ],
  ];

  it.each(CASES)('%s', (_name, html) => {
    const report = validateHtml(html);
    expect(report.errors).toEqual([]);
    expect(report.passed).toBe(true);
    // Sem perdas: o sanitizador devolve o mesmo HTML (já normalizado pelo parser).
    const once = sanitizeHtml(html);
    expect(once.removals).toEqual([]);
    expect(report.html).toBe(once.html);
  });

  it('o relatório conta os bytes (UTF-8) e lista as seções na ordem', () => {
    const report = validateHtml(page());
    expect(report.sections).toEqual([...SECTION_ORDER_DEFAULT]);
    expect(report.bytes).toBe(new TextEncoder().encode(report.html).length);
  });
});

describe('seções', () => {
  it('as obrigatórias não podem faltar; as opcionais só avisam', () => {
    for (const required of REQUIRED_SECTIONS) {
      expect(codes(page(SECTION_ORDER_DEFAULT, [required])), required).toContain('SECTION_MISSING');
    }
    const report = validateHtml(page(SECTION_ORDER_DEFAULT, ['visual_proof', 'guarantee']));
    expect(report.passed).toBe(true);
    expect(report.warnings.map((w) => w.message)).toEqual([
      'não há a seção visual_proof',
      'não há a seção guarantee',
    ]);
  });

  it('a ordem do celular: uma das duas canônicas; com o nível de consciência dado, só a dele', () => {
    const shuffled = [...SECTION_ORDER_DEFAULT].reverse();
    expect(codes(page(shuffled))).toContain('SECTIONS_ORDER');
    expect(codes(page(SECTION_ORDER_PRODUCT_AWARE))).toEqual([]); // sem nível: vale qualquer das duas
    expect(codes(page(SECTION_ORDER_PRODUCT_AWARE), { awareness: 'problem_aware' })).toContain(
      'SECTIONS_ORDER',
    );
    expect(codes(page(SECTION_ORDER_DEFAULT), { awareness: 'product_aware' })).toContain(
      'SECTIONS_ORDER',
    );
    expect(codes(page(SECTION_ORDER_PRODUCT_AWARE), { awareness: 'most_aware' })).toEqual([]);
    expect(codes(page(SECTION_ORDER_DEFAULT), { awareness: 'solution_aware' })).toEqual([]);
  });

  it('seção repetida e conteúdo fora dos componentes são erros', () => {
    expect(codes(page() + SECTIONS.faq)).toContain('SECTION_DUPLICATED');
    expect(codes(`<p>solto</p>${page()}`)).toContain('CONTENT_OUTSIDE_SECTION');
    expect(codes(`texto solto${page()}`)).toContain('CONTENT_OUTSIDE_SECTION');
    expect(codes(`${page()}<div class="outra">x</div>`)).toContain('CONTENT_OUTSIDE_SECTION');
  });

  it('a promessa tem exatamente um h2', () => {
    expect(codes(page().replace('<h2>Folds flat. Fits any drawer.</h2>', ''))).toContain(
      'PROMISE_HEADING',
    );
    expect(codes(page().replace('</h2>', '</h2><h2>de novo</h2>'))).toContain('PROMISE_HEADING');
  });

  it('benefícios de 3 a 6 e perguntas de 3 a 8, cada uma com um summary', () => {
    expect(
      codes(page().replace('<li><strong>Easy clean</strong> — dishwasher safe</li>', '')),
    ).toContain('BENEFITS_COUNT');
    expect(codes(page().replace('</ul>', `${'<li>x</li>'.repeat(4)}</ul>`))).toContain(
      'BENEFITS_COUNT',
    );
    expect(
      codes(page().replace('<details><summary>Returns?</summary><p>30 days.</p></details>', '')),
    ).toContain('FAQ_COUNT');
    expect(codes(page().replace('<summary>Size?</summary>', ''))).toContain('FAQ_SUMMARY');
  });
});

describe('regras de marcação', () => {
  it('tabela com mais de 2 colunas não cabe em 375 px', () => {
    expect(codes(page().replace('</td></tr>', '</td><td>c</td></tr>'))).toContain('TABLE_COLUMNS');
  });

  it('imagem precisa de alt, tamanho e lazy; e só de cdn.shopify.com', () => {
    expect(codes(page().replace('alt="Shown on a 12 in shelf"', 'alt=""'))).toContain(
      'IMAGE_ALT_MISSING',
    );
    expect(codes(page().replace(' width="800" height="800"', ''))).toContain('IMAGE_SIZE_MISSING');
    expect(codes(page().replace(' loading="lazy"', ''))).toContain('IMAGE_NOT_LAZY');
    expect(codes(page().replace('cdn.shopify.com', 'evil.example'))).toContain('IMAGE_SRC_INVALID');
  });

  it('o que o sanitizador teria de tirar vira erro para o agente corrigir', () => {
    expect(codes(page() + '<script>alert(1)</script>')).toContain('TAG_NOT_ALLOWED');
    expect(codes(page().replace('<h3>Questions</h3>', '<h4>Questions</h4>'))).toContain(
      'HEADING_LEVEL',
    );
    expect(
      codes(page().replace('<h2>Folds', '<h1>Folds').replace('drawer.</h2>', 'drawer.</h1>')),
    ).toContain('HEADING_LEVEL');
    expect(codes(page().replace('class="hf-faq"', 'class="hf-faq visually-hidden"'))).toContain(
      'CLASS_NOT_ALLOWED',
    );
    expect(
      codes(page().replace('width:100%;border-collapse', 'position:fixed;border-collapse')),
    ).toContain('STYLE_NOT_ALLOWED');
    expect(
      codes(page().replace('<p>30-day returns.</p>', '<a href="javascript:alert(1)">x</a>')),
    ).toContain('LINK_NOT_HTTPS');
    expect(codes(page().replace('<h3>Questions</h3>', '<h3 onclick="x">Questions</h3>'))).toContain(
      'ATTRIBUTE_NOT_ALLOWED',
    );
    const message = validateHtml(page() + '<iframe src="x"></iframe>').errors.find(
      (e) => e.code === 'TAG_NOT_ALLOWED',
    )?.message;
    expect(message).toBe('<iframe> não é permitido (removido com o conteúdo)');
  });

  it('o mesmo erro repetido aparece uma vez', () => {
    const many = page() + `${'<script>1</script>'.repeat(5)}`;
    expect(validateHtml(many).errors.filter((e) => e.code === 'TAG_NOT_ALLOWED')).toHaveLength(1);
  });
});

describe('texto curto (ADR-060): a promessa em até 2 frases e 35 palavras; nenhum parágrafo com mais de 3 frases', () => {
  const withPromise = (text: string) =>
    page().replace('<p>A colander that collapses to 2 inches.</p>', `<p>${text}</p>`);

  it('duas frases curtas passam; a terceira frase é PROMISE_TOO_LONG', () => {
    expect(validateHtml(withPromise('A colander that folds. It fits any drawer.')).passed).toBe(
      true,
    );
    const long = validateHtml(withPromise('It folds. It fits. It rinses fast.'));
    expect(long.errors.map((e) => e.code)).toEqual(['PROMISE_TOO_LONG']);
    expect(long.errors[0]?.message).toContain('3 frase(s)');
  });

  it('mais de 35 palavras na promessa também é PROMISE_TOO_LONG, mesmo numa frase só', () => {
    const words = Array.from({ length: 36 }, (_, i) => `word${i}`).join(' ');
    expect(codes(withPromise(`${words}.`))).toEqual(['PROMISE_TOO_LONG']);
    const ok = Array.from({ length: 35 }, (_, i) => `word${i}`).join(' ');
    expect(validateHtml(withPromise(`${ok}.`)).passed).toBe(true);
  });

  it('um parágrafo com 4 frases é PARAGRAPH_TOO_LONG e diz a seção; dividido em dois <p>, passa', () => {
    const dense = page().replace('<p>30-day money back.</p>', '<p>One. Two. Three. Four.</p>');
    const report = validateHtml(dense);
    expect(report.errors.map((e) => e.code)).toEqual(['PARAGRAPH_TOO_LONG']);
    expect(report.errors[0]?.message).toContain('guarantee');
    const split = page().replace(
      '<p>30-day money back.</p>',
      '<p>One. Two.</p><p>Three. Four.</p>',
    );
    expect(validateHtml(split).passed).toBe(true);
  });
});

describe('tamanho (60 KB)', () => {
  const padded = (extraBytes: number) =>
    page().replace('<p>30-day returns.</p>', `<p>${'a'.repeat(extraBytes)}</p>`);

  it('no limite passa; um byte acima não', () => {
    const base = new TextEncoder().encode(validateHtml(padded(0)).html).length;
    const edge = padded(MAX_PAGE_BYTES - base);
    expect(validateHtml(edge).bytes).toBe(MAX_PAGE_BYTES);
    expect(codes(edge)).toEqual([]);
    expect(codes(padded(MAX_PAGE_BYTES - base + 1))).toContain('SIZE_OVER_LIMIT');
  });

  it('o limite é configurável e conta bytes, não caracteres', () => {
    expect(codes(page(), { maxBytes: 100 })).toContain('SIZE_OVER_LIMIT');
    const accents = page().replace('<p>30-day returns.</p>', `<p>${'ç'.repeat(40)}</p>`);
    expect(validateHtml(accents).bytes).toBeGreaterThan(validateHtml(page()).bytes + 40);
  });
});

describe('vazio e entrada anormal', () => {
  it('página vazia, só espaços ou só scripts: EMPTY', () => {
    for (const input of ['', '   ', '<script>alert(1)</script>']) {
      expect(codes(input), input).toContain('EMPTY');
    }
  });

  it('entrada enorme demais é recusada sem ser analisada', () => {
    expect(codes('x'.repeat(2_000_001))).toEqual(
      expect.arrayContaining(['INPUT_TOO_LARGE', 'EMPTY']),
    );
  });

  it('aninhamento fundo demais é erro', () => {
    expect(codes(`<div class="hf-promise">${'<div>'.repeat(60)}x</div></div>`)).toContain(
      'TOO_DEEP',
    );
  });
});

describe('mensagens e casos de borda', () => {
  it('tag desconhecida desembrulhada não diz que o conteúdo foi removido; script diz', () => {
    const font = validateHtml(page() + '<font>x</font>').errors.find(
      (e) => e.code === 'TAG_NOT_ALLOWED',
    );
    expect(font?.message).toBe('<font> não é permitido');
  });

  it('imagem sem o atributo alt (e não só vazio) também é erro', () => {
    expect(codes(page().replace(' alt="Shown on a 12 in shelf"', ''))).toContain(
      'IMAGE_ALT_MISSING',
    );
  });

  it('uma página que não se estabiliza é descartada com o motivo', () => {
    const report = validateHtml(page(), { maxPasses: 0 });
    expect(report.passed).toBe(false);
    expect(report.errors.map((e) => e.code)).toEqual(expect.arrayContaining(['UNSTABLE', 'EMPTY']));
  });
});
