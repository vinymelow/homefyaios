/**
 * A biblioteca de componentes como código (skill `pdp-assembly`): o que ela monta é exatamente o que o validador aceita, sem
 * perda, nas duas ordens de seção, e texto de fora nunca vira marcação.
 */
import { describe, expect, it } from 'vitest';
import {
  COMPONENT_TEMPLATES,
  PAGE_SECTION_CLASSES,
  SECTION_ORDER_DEFAULT,
  SECTION_ORDER_PRODUCT_AWARE,
  assemblePage,
  escapeHtml,
  sanitizeHtml,
  textRuns,
  validateHtml,
  type PageContent,
} from '../src';

const CONTENT: PageContent = {
  headline: 'Folds flat. Fits any drawer.',
  subheadline: 'A colander that collapses to 2 inches.',
  proof: {
    src: 'https://cdn.shopify.com/s/files/1/0001/a.jpg',
    alt: 'Colander on a 12 in shelf',
    caption: 'Shown on a 12 in deep shelf',
  },
  benefits: [
    { lead: 'Saves space', text: 'folds to 2 in' },
    { text: 'Heat safe to 450 F' },
    { lead: 'Easy clean', text: 'dishwasher safe' },
  ],
  steps: ['Pull the rim', 'Rinse', 'Fold'],
  specs: [
    { label: 'Size', value: '12.6 x 4.3 x 3.1 in (32 x 11 x 8 cm)' },
    { label: 'Material', value: 'Silicone & stainless steel' },
  ],
  shippingLine: 'Delivery details are shown at checkout.',
  returnsLine: '30-day returns.',
  faq: [
    { q: 'How tall is it?', a: '4.3 in tall.' },
    { q: 'What is it made of?', a: 'Silicone.' },
    { q: 'Can I return it?', a: 'Yes, within 30 days.' },
  ],
  guarantee: { title: 'Our promise', text: '30-day money back.' },
};

describe('assemblePage', () => {
  it('a página completa passa no validador, sem erro e sem nada removido', () => {
    const html = assemblePage(CONTENT);
    const report = validateHtml(html);
    expect(report.errors).toEqual([]);
    expect(report.passed).toBe(true);
    expect(report.sections).toEqual([...SECTION_ORDER_DEFAULT]);
    expect(sanitizeHtml(html).html).toBe(html); // o que ela escreve já é o que o sanitizador devolveria
    expect(report.warnings).toEqual([]);
  });

  it('consciência alta usa a segunda ordem (especificações e frete logo depois da promessa)', () => {
    for (const awareness of ['product_aware', 'most_aware'] as const) {
      const html = assemblePage(CONTENT, { awareness });
      const report = validateHtml(html, { awareness });
      expect(report.errors).toEqual([]);
      expect(report.sections).toEqual([...SECTION_ORDER_PRODUCT_AWARE]);
    }
    expect(
      validateHtml(assemblePage(CONTENT, { awareness: 'unaware' }), { awareness: 'unaware' })
        .passed,
    ).toBe(true);
  });

  it('o que falta de insumo some, sem inventar: sem imagem, sem passos e sem garantia a página ainda passa', () => {
    const html = assemblePage({ ...CONTENT, proof: null, steps: [], guarantee: null });
    const report = validateHtml(html);
    expect(report.passed).toBe(true);
    expect(report.sections).not.toContain('visual_proof');
    expect(report.sections).not.toContain('how_it_works');
    expect(report.sections).not.toContain('guarantee');
    expect(report.warnings.map((w) => w.message).join(' ')).toContain('visual_proof');
    expect(
      assemblePage({ ...CONTENT, proof: undefined, steps: undefined, guarantee: undefined }),
    ).toBe(html);
  });

  it('imagem de fora do CDN da Shopify não entra (nunca se inventa URL)', () => {
    for (const src of [
      'https://evil.example/a.jpg',
      'http://cdn.shopify.com/a.jpg',
      'javascript:alert(1)',
    ]) {
      const html = assemblePage({ ...CONTENT, proof: { src, alt: 'x', caption: 'y' } });
      expect(html).not.toContain('<img');
      expect(validateHtml(html).passed).toBe(true);
    }
  });

  it('o tamanho da imagem é o informado, ou 800 x 800', () => {
    const sized = assemblePage({
      ...CONTENT,
      proof: { ...CONTENT.proof!, width: 640, height: 480 },
    });
    expect(sized).toContain('width="640" height="480"');
    expect(assemblePage(CONTENT)).toContain('width="800" height="800"');
  });

  it('texto é sempre escapado: marcação vinda de fora vira texto, e a página continua válida', () => {
    const html = assemblePage({
      ...CONTENT,
      headline: '<script>alert(1)</script> & "aspas"',
      benefits: [{ lead: '<b>x</b>', text: 'a < b' }, ...CONTENT.benefits.slice(1)],
    });
    expect(html).not.toContain('<script');
    expect(html).toContain('&lt;script&gt;alert(1)&lt;/script&gt; &amp; &quot;aspas&quot;');
    expect(validateHtml(html).passed).toBe(true);
    expect(escapeHtml(`<&>"`)).toBe('&lt;&amp;&gt;&quot;');
  });

  it('ADR-061 · o visual vai inline: cor, fundo, cantos e cartões, tudo dentro da lista fechada (nada removido)', () => {
    const html = assemblePage(CONTENT);
    for (const piece of [
      'background-color:#',
      'border-radius:',
      'border:1px solid #',
      'display:flex',
      'font-size:',
    ]) {
      expect(html, piece).toContain(piece);
    }
    expect(sanitizeHtml(html).removals).toEqual([]);
    // Nada que o tema da loja pudesse sobrepor ou que carregasse recurso de fora.
    expect(html).not.toMatch(/position:|z-index|url\(|display:none|<style|<script/);
  });

  it('ADR-061 · várias imagens (até 3) em molduras, e uma imagem sob a tabela; a de fora do CDN é pulada', () => {
    const img = (n: number) => ({
      src: `https://cdn.shopify.com/s/files/1/00${n}.jpg`,
      alt: `Foto ${n}`,
      caption: `Legenda ${n}`,
    });
    const html = assemblePage({
      ...CONTENT,
      proof: [img(1), { ...img(2), src: 'https://evil.example/x.jpg' }, img(3), img(4), img(5)],
      specsImage: img(9),
    });
    expect((html.match(/<img /g) ?? []).length).toBe(3); // 2 da prova visual (a de fora e as além de 3 não entram) + 1 sob a tabela
    expect(html).toContain('00.jpg'.replace('00', '001'));
    expect(html).toContain('Legenda 9');
    expect(html).not.toContain('evil.example');
    expect(validateHtml(html).passed).toBe(true);
    // Uma lista vazia, ou só com imagem de fora, tira a seção, sem erro.
    for (const proof of [[], [{ ...img(1), src: 'https://evil.example/x.jpg' }]]) {
      const bare = assemblePage({ ...CONTENT, proof });
      expect(validateHtml(bare).sections).not.toContain('visual_proof');
    }
    expect(
      assemblePage({
        ...CONTENT,
        proof: null,
        specsImage: { ...img(1), src: 'http://cdn.shopify.com/a.jpg' },
      }),
    ).not.toContain('<img');
  });

  it('ADR-061 · a abertura escura: fichas de número e a imagem do produto dentro do bloco; até 4 fichas; imagem de fora não entra', () => {
    const hero = {
      src: 'https://cdn.shopify.com/s/files/1/hero.jpg',
      alt: 'Produto sozinho num fundo escuro',
      caption: 'Estúdio',
    };
    const highlights = [
      { value: '6', label: 'massage heads' },
      { value: '4', label: 'speed levels' },
      { value: '3', label: 'automatic modes' },
      { value: '12 V', label: 'battery' },
      { value: '9', label: 'não entra: só 4 fichas' },
    ];
    const html = assemblePage({ ...CONTENT, highlights, hero });
    const promise =
      /<div class="hf-promise"[\s\S]*?<\/div><div class="hf-proof"/.exec(html)?.[0] ?? '';
    expect(promise).toContain('hero.jpg'); // a imagem está DENTRO do bloco da promessa
    expect(promise).toContain('>12 V</strong>');
    expect(promise).not.toContain('só 4 fichas');
    expect(validateHtml(html).passed).toBe(true);
    // O texto das fichas é lido como qualquer linha da página (o Auditor o vê).
    expect(textRuns(html).map((r) => r.text)).toContain('6 massage heads');
    expect(
      assemblePage({ ...CONTENT, hero: { ...hero, src: 'https://evil.example/x.jpg' } }),
    ).not.toContain('evil.example');
    expect(assemblePage({ ...CONTENT, highlights: [], hero: null })).not.toContain(
      '<ul style="list-style:none;margin:0 0 18px',
    );
  });

  it('ADR-061 · benefícios: o que tem foto vira reportagem (até 3); o resto, UMA lista com divisórias; foto de fora vai para a lista', () => {
    const photo = (n: number) => ({
      src: `https://cdn.shopify.com/s/files/1/b${n}.jpg`,
      alt: `Foto ${n}`,
      caption: `L${n}`,
    });
    const html = assemblePage({
      ...CONTENT,
      benefits: [
        { lead: 'A', text: 'primeiro', image: photo(1) },
        { lead: 'B', text: 'segundo', image: photo(2) },
        { lead: 'C', text: 'terceiro', image: photo(3) },
        { lead: 'D', text: 'quarto passa de três', image: photo(4) },
        {
          lead: 'E',
          text: 'foto de fora',
          image: { ...photo(5), src: 'https://evil.example/x.jpg' },
        },
        { text: 'sem foto nem destaque' },
      ],
    });
    expect((html.match(/b[1-4]\.jpg/g) ?? []).length).toBe(3); // só 3 reportagens
    expect(html).not.toContain('evil.example');
    const lists = html.split('<ul ').length - 1;
    expect(lists).toBe(2); // uma das reportagens, uma das linhas
    expect(html).toContain('>D</strong>Quarto passa de três</li>'); // o quarto desceu para a lista
    expect(html).toContain('>sem foto nem destaque</li>');
    // A última linha não leva divisória embaixo; as outras levam.
    expect((html.match(/border-bottom:1px solid #dfe6ea;font-size:15px/g) ?? []).length).toBe(2);
    expect(validateHtml(html).passed).toBe(true);
    expect(validateHtml(html).errors).toEqual([]);
    // Só reportagens, só linhas, e nenhum benefício com imagem.
    const onlyRows = assemblePage(CONTENT);
    expect(onlyRows.split('<ul ').length - 1).toBe(1);
    const noRows = assemblePage({
      ...CONTENT,
      benefits: CONTENT.benefits.map((b, i) => ({ ...b, image: photo(i + 1) })),
    });
    expect(noRows.split('<ul ').length - 1).toBe(1);
    expect(validateHtml(noRows).passed).toBe(true);
  });

  it('ADR-061 · passos: o número vai num círculo e o texto ao lado', () => {
    const html = assemblePage(CONTENT);
    expect(html).toContain('border-radius:50%');
    expect(textRuns(html).map((r) => r.text)).toEqual(
      expect.arrayContaining(['1 Pull the rim', '3 Fold']),
    );
    expect(validateHtml(html).passed).toBe(true);
  });

  it('ADR-061 · fotos: uma ocupa a largura, duas ficam lado a lado, três = uma grande e duas lado a lado', () => {
    const img = (n: number) => ({
      src: `https://cdn.shopify.com/s/files/1/p${n}.jpg`,
      alt: `Foto ${n}`,
      caption: `L${n}`,
    });
    const flex = (html: string) =>
      (html.match(/display:flex;flex-wrap:wrap;gap:12px/g) ?? []).length;
    expect(flex(assemblePage({ ...CONTENT, proof: [img(1)] }))).toBe(0);
    expect(flex(assemblePage({ ...CONTENT, proof: [img(1), img(2)] }))).toBe(1);
    const three = assemblePage({ ...CONTENT, proof: [img(1), img(2), img(3)] });
    expect(flex(three)).toBe(1);
    expect(three.indexOf('p1.jpg')).toBeLessThan(
      three.indexOf('display:flex;flex-wrap:wrap;gap:12px'),
    );
    expect(validateHtml(three).passed).toBe(true);
  });

  it('ADR-061 · a garantia é um bloco escuro e só entra quando existe', () => {
    expect(assemblePage(CONTENT)).toContain('class="hf-guarantee" style="background-color:#0d1618');
    expect(assemblePage({ ...CONTENT, guarantee: null })).not.toContain('hf-guarantee');
  });

  it('ADR-061 · a cor de destaque é só hexadecimal de 6 dígitos; qualquer outra coisa volta ao padrão', () => {
    expect(assemblePage(CONTENT, { accent: '#8a1c12' })).toContain('color:#8a1c12');
    expect(assemblePage(CONTENT, { accent: '#8A1C12' })).toContain('color:#8a1c12'); // minúsculas, como o sanitizador devolve
    for (const bad of ['red', 'url(x)', '#fff', '#12345g', 'expression(1)']) {
      expect(assemblePage(CONTENT, { accent: bad }), bad).toBe(assemblePage(CONTENT));
    }
    for (const accent of ['#8a1c12', '#000000', '#ffffff']) {
      expect(validateHtml(assemblePage(CONTENT, { accent })).passed, accent).toBe(true);
    }
  });

  it('ADR-061 · o destaque do benefício abre o cartão e o texto seguinte começa com maiúscula', () => {
    const html = assemblePage(CONTENT);
    expect(html).toContain('Saves space</strong>Folds to 2 in');
    expect(html).toContain('>Heat safe to 450 F</li>'); // sem destaque, o texto fica como veio
  });

  it('cada seção tem o seu componente documentado, com a classe que o validador reconhece', () => {
    expect(Object.keys(COMPONENT_TEMPLATES).sort()).toEqual([...SECTION_ORDER_DEFAULT].sort());
    for (const [cls, name] of Object.entries(PAGE_SECTION_CLASSES)) {
      expect(COMPONENT_TEMPLATES[name]).toContain(`class="${cls}"`);
    }
  });
});
