/**
 * O prompt de design (ADR-063): o brief do Curlify reproduz a estrutura do prompt que o dono aprovou; bloco sem fato sai da
 * arquitetura; nada entra sem estar no brief.
 */
import { describe, expect, it } from 'vitest';
import { DesignBrief, DEFAULT_PLACEHOLDERS } from '@homefy/contracts/agents';
import { renderDesignPrompt } from '../../src/design/prompt';

const F = (n: number): string => `0197a5c0-0000-7000-8000-${String(n).padStart(12, '0')}`;

const curlify = {
  contract_version: '1.0.0',
  product: {
    name: 'Curlify™ cordless automatic hair curler',
    url: 'https://homefyshop.online/products/curlify',
    price_cents: 3990,
    compare_at_cents: 9900,
    variants: ['White', 'Black', 'Rosé'],
  },
  category_role: 'DTC beauty',
  layout_reference: 'https://uk.pulsetto.tech',
  brand_direction:
    'Homefy: "Cozy details for everyday living." Warm, calm. Cream base, one rosé accent taken from the Rosé variant, soft charcoal text. Elegant serif for headlines, clean sans for body.',
  facts: [
    { text: 'Automatic rotating barrel, one-button operation.', fact_ids: [F(1)] },
    { text: '6 heat settings, 150–200°C. Auto shut-off after 10 minutes.', fact_ids: [F(2), F(3)] },
    { text: 'Cordless: 5000 mAh battery, USB-C charging, about 4 h charge.', fact_ids: [F(4)] },
  ],
  placeholders: [...DEFAULT_PLACEHOLDERS, 'RUN_TIME', 'DIMENSIONS', 'WEIGHT'],
  banned: ['award-winning', '#1 best-selling', 'salon-quality'],
  headline_direction: 'Curls that do themselves.',
  blocks: {
    problem: {
      text: 'curling irons mean cords, burnt fingers, sore arms and twenty minutes at the mirror.',
      fact_ids: [F(1)],
    },
    steps: [
      { title: 'Section', text: 'comb first, sections of ½"–1"', fact_ids: [F(5)] },
      { title: 'Press', text: 'the barrel winds the section in', fact_ids: [F(1)] },
      { title: 'Release', text: 'a finished curl drops out', fact_ids: [F(1)] },
    ],
    feature_cards: [
      { title: 'Auto-rotating barrel', text: 'it turns so the wrist does not', fact_ids: [F(1)] },
      { title: 'Auto shut-off', text: 'off by itself after 10 minutes', fact_ids: [F(3)] },
    ],
    guide: {
      title: 'Heat guide',
      columns: [
        { label: 'Fine hair', value: '{{HEAT_GUIDE}}' },
        { label: 'Normal hair', value: '{{HEAT_GUIDE}}' },
        { label: 'Thick hair', value: '{{HEAT_GUIDE}}' },
      ],
      fact_ids: [F(2)],
    },
    without_with: {
      without: ['Tethered to the nearest socket', 'Wrapping every section by hand'],
      with: ['Curl in any room', 'The barrel does the wrapping'],
      fact_ids: [F(1), F(4)],
    },
    big_figure: { figure: '1 button', caption: 'is all there is to learn', fact_ids: [F(1)] },
    use_case: { text: 'Curlify in a handbag: battery, USB-C and size.', fact_ids: [F(4)] },
    box: ['curler', 'USB-C cable', 'user manual'],
    specs: [
      { label: 'Battery', value: '5000 mAh' },
      { label: 'Run time', value: '{{RUN_TIME}}' },
    ],
    faq_topics: ['safety', 'hair types', 'charging', 'shipping', 'returns'],
  },
  assets: [
    {
      name: 'Hero loop',
      brief: 'hair drawn in and released as a finished curl, 5–8s.',
      ratio: '4:5',
    },
    { name: 'On-the-go', brief: 'the curler in a handbag beside phone and keys.', ratio: '1:1' },
  ],
};

describe('DesignBrief', () => {
  it('aceita o brief do Curlify', () => {
    expect(DesignBrief.safeParse(curlify).success).toBe(true);
  });

  it('recusa frase sem fato, marcador fora do padrão e preço anterior que não é maior', () => {
    const noFact = { ...curlify, facts: [{ text: 'Salon results.', fact_ids: [] }] };
    expect(DesignBrief.safeParse(noFact).success).toBe(false);
    expect(DesignBrief.safeParse({ ...curlify, placeholders: ['rating'] }).success).toBe(false);
    const fakeDiscount = { ...curlify, product: { ...curlify.product, compare_at_cents: 3990 } };
    expect(DesignBrief.safeParse(fakeDiscount).success).toBe(false);
  });
});

describe('renderDesignPrompt', () => {
  const brief = DesignBrief.parse(curlify);
  const text = renderDesignPrompt(brief);

  it('traz as partes fixas do prompt aprovado, na ordem', () => {
    const order = [
      'ROLE',
      'REFERENCES',
      'BRAND DIRECTION',
      'PRODUCT DATA (single source of truth; never invent facts beyond this)',
      'PAGE ARCHITECTURE',
      'COPY RULES',
      'MOTION SYSTEM',
      'RESPONSIVE',
      'ASSETS TO PRODUCE',
      'TEMPLATE READINESS',
      'OUTPUT',
    ].map((h) => text.indexOf(`\n${h}`) + (h === 'ROLE' ? 1 : 0));
    expect(text.startsWith('ROLE\n')).toBe(true);
    expect(order.slice(1).every((at) => at > 0)).toBe(true);
    expect([...order.slice(1)].sort((a, b) => a - b)).toEqual(order.slice(1));
    expect(text).toContain('Honour prefers-reduced-motion');
    expect(text).toContain('data-ph="NAME"');
  });

  it('usa só os dados do brief: preço em dólares, variantes, fatos, marcadores e proibições', () => {
    expect(text).toContain('Price $39.90, compare-at $99.');
    expect(text).toContain('- Variants: White, Black, Rosé (same price).');
    expect(text).toContain('- 6 heat settings, 150–200°C. Auto shut-off after 10 minutes.');
    expect(text).toContain('{{SHIPPING_PROMISE}}, {{DELIVERY_TIME}}, {{GUARANTEE}}');
    expect(text).toContain('"award-winning", "#1 best-selling", "salon-quality", sold counters');
    expect(text).toContain('Headline direction: "Curls that do themselves."');
    expect(text).toContain('- Layout and motion reference: https://uk.pulsetto.tech.');
    expect(text).not.toContain('[[');
  });

  it('monta os 15 blocos do mestre quando todos têm conteúdo', () => {
    const items = text.match(/^\d+\. /gm) ?? [];
    expect(items.filter((i) => Number.parseInt(i, 10) <= 15)).toContain('15. ');
    expect(text).toContain(
      '1. Announcement ticker. Seamless loop of {{SHIPPING_PROMISE}} · {{GUARANTEE}} · Secure checkout.',
    );
    expect(text).toContain('7. Heat guide. Simple card in 3 columns');
    expect(text).toContain('8. Social proof.');
    expect(text).toContain('One oversized figure: "1 button", caption "is all there is to learn".');
    expect(text).toContain('15. Footer');
  });

  it('bloco sem fato sai da arquitetura e os seguintes são renumerados', () => {
    const bare = DesignBrief.parse({
      ...curlify,
      product: { ...curlify.product, compare_at_cents: null, variants: [] },
      layout_reference: null,
      placeholders: ['SUPPORT_EMAIL'],
      banned: [],
      blocks: {
        ...curlify.blocks,
        problem: null,
        steps: [],
        feature_cards: [],
        guide: null,
        without_with: null,
        big_figure: null,
        use_case: null,
        box: [],
        specs: [],
      },
    });
    const out = renderDesignPrompt(bare);
    expect(out).toContain('Price $39.90.');
    expect(out).not.toContain('compare-at $');
    expect(out).not.toContain('Variants');
    expect(out).not.toContain('Layout and motion reference');
    expect(out).toContain('1. Announcement ticker. Seamless loop of Secure checkout.');
    expect(out).not.toContain('Social proof');
    expect(out).not.toContain('Problem.');
    expect(out).not.toContain('How it works.');
    expect(out).not.toContain('Without / With');
    expect(out).not.toContain("What's in the box");
    expect(out).toContain('5. FAQ accordion (safety, hair types, charging, shipping, returns).');
    expect(out).toContain('7. Footer');
    expect(out).toContain('- Do not use: sold counters, countdown timers');
  });

  it('cobre os ramos parciais: só passos, só cartões, só listas, só a caixa, preço inteiro', () => {
    const partial = DesignBrief.parse({
      ...curlify,
      product: {
        ...curlify.product,
        price_cents: 4000,
        compare_at_cents: null,
        variants: ['White'],
      },
      blocks: { ...curlify.blocks, feature_cards: [], big_figure: null, specs: [] },
    });
    const a = renderDesignPrompt(partial);
    expect(a).toContain('Price $40.');
    expect(a).toContain('How it works. Steps: Section');
    expect(a).not.toContain('Feature cards');
    expect(a).toContain('Two lists side by side.');
    expect(a).not.toContain('One oversized figure');
    expect(a).toContain(
      "What's in the box + specifications. In the box: curler, USB-C cable, user manual.",
    );
    expect(a).not.toContain('swatches');
    const other = DesignBrief.parse({
      ...curlify,
      blocks: { ...curlify.blocks, steps: [], without_with: null, box: [] },
    });
    const b = renderDesignPrompt(other);
    expect(b).toContain('How it works. Feature cards: Auto-rotating barrel');
    expect(b).toContain('Without / With. One oversized figure');
    expect(b).toContain(
      "What's in the box + specifications. Specifications table: Battery: 5000 mAh",
    );
  });
});
