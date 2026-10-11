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

  it('cada seção tem o seu componente documentado, com a classe que o validador reconhece', () => {
    expect(Object.keys(COMPONENT_TEMPLATES).sort()).toEqual([...SECTION_ORDER_DEFAULT].sort());
    for (const [cls, name] of Object.entries(PAGE_SECTION_CLASSES)) {
      expect(COMPONENT_TEMPLATES[name]).toContain(`class="${cls}"`);
    }
  });
});
