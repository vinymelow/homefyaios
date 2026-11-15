/**
 * O Auditor determinístico nos cantos que o corpus não toca: ofertas ativas, estoque real, Natal antes e depois do limite,
 * documento nos fatos, ausência de CopyDoc, o teto de achados e a regra do veredicto.
 */
import { assemblePage } from '@homefy/html';
import { describe, expect, it } from 'vitest';
import { auditPage, numbersOf, type AuditFact, type AuditInput } from '../../src/audit/auditor';
import { loadCorpus } from '../../src/audit/corpus';

const base = loadCorpus().find((c) => c.id === 'K01')!.input;
const CN = {
  id: 'CN-01',
  name: 'Fornecedor X',
  shipsFrom: 'China',
  processingMin: 1,
  processingMax: 3,
  transitMin: 8,
  transitMax: 15,
};
const page = (over: Partial<Parameters<typeof assemblePage>[0]> = {}) =>
  assemblePage({
    headline: 'Folds flat. Fits any drawer.',
    subheadline: 'A colander that collapses to 2 inches.',
    benefits: [{ text: 'folds down to 2 in tall' }, { text: 'rated to 450 F' }, { text: '4 cups' }],
    specs: [{ label: 'Size', value: '12.6 x 4.3 x 3.1 in (32 x 11 x 8 cm)' }],
    shippingLine: 'Shipping and delivery details are shown at checkout.',
    returnsLine: 'See our returns policy for details.',
    faq: [
      { q: 'Q1?', a: 'A1.' },
      { q: 'Q2?', a: 'A2.' },
      { q: 'Q3?', a: 'A3.' },
    ],
    ...over,
  });
const audit = (over: Partial<AuditInput> = {}) => auditPage({ ...base, ...over });
const rules = (input: Partial<AuditInput>) => audit(input).issues.map((i) => i.rule_id);

describe('numbersOf', () => {
  it('lê números inteiros, decimais e com milhar, sem o separador', () => {
    expect(numbersOf('12.6 x 4.3 in, 1,240 reviews, 450 F, 3,5')).toEqual([
      '12.6',
      '4.3',
      '1240',
      '450',
      '3.5',
    ]);
    expect(numbersOf('sem número')).toEqual([]);
  });
});

describe('ofertas ativas são a única fonte de urgência e desconto', () => {
  const offer = {
    id: 'OFF-1',
    label: 'Black Friday — 20% off',
    startsAt: new Date('2026-10-01T00:00:00Z'),
    endsAt: new Date('2026-12-01T00:00:00Z'),
    urgencyAllowed: ['ends tonight'],
  };
  const withOffer = { policies: { ...base.policies, activeOffers: [offer] } };

  it('a frase de urgência permitida e o desconto da oferta passam; outra frase não', () => {
    expect(
      rules({ ...withOffer, html: page({ subheadline: 'Offer ends tonight.' }) }),
    ).not.toContain('C3-time');
    expect(
      rules({ ...withOffer, html: page({ subheadline: '20% off for Black Friday.' }) }),
    ).not.toContain('C3-price');
    expect(rules({ ...withOffer, html: page({ subheadline: 'Sale ends tomorrow.' }) })).toContain(
      'C3-time',
    );
    expect(rules({ html: page({ subheadline: 'Offer ends tonight.' }) })).toContain('C3-time'); // sem oferta ativa
  });
});

describe('estoque real', () => {
  it('"Only N left" vale quando o estoque real é no máximo N; senão é escassez falsa', () => {
    const only = page({ subheadline: 'Only 5 left.' });
    expect(rules({ html: only, product: { ...base.product, inventoryTotal: 5 } })).not.toContain(
      'C3-stock',
    );
    expect(rules({ html: only, product: { ...base.product, inventoryTotal: 6 } })).toContain(
      'C3-stock',
    );
    const issue = audit({
      html: only,
      product: { ...base.product, inventoryTotal: 6 },
    }).issues.find((i) => i.rule_id === 'C3-stock');
    expect(issue?.evidence).toContain('estoque real: 6');
    expect(
      audit({ html: only, product: { ...base.product, inventoryTotal: null } }).issues.find(
        (i) => i.rule_id === 'C3-stock',
      )?.evidence,
    ).toContain('ainda não tem estoque real');
  });
});

describe('entrega e Natal', () => {
  const withSupplier = { policies: { ...base.policies, suppliers: [CN] } };

  it('promessa de Natal antes do limite do produto passa; depois, não; sem fornecedor medido, nunca', () => {
    const xmas = page({ subheadline: 'Order now, in time for Christmas.' });
    expect(
      rules({ ...withSupplier, html: xmas, now: new Date('2026-11-20T12:00:00Z') }),
    ).not.toContain('C4-xmas');
    expect(rules({ ...withSupplier, html: xmas, now: new Date('2026-11-28T12:00:00Z') })).toContain(
      'C4-xmas',
    );
    expect(rules({ html: xmas })).toContain('C4-missing');
  });

  it('a faixa de entrega que bate ou é mais lenta passa; mais rápida bloqueia, e o fornecedor também casa pelo id', () => {
    const line = (days: string) => page({ shippingLine: `Delivery in ${days} business days.` });
    expect(rules({ ...withSupplier, html: line('9-18') })).not.toContain('C4-range');
    expect(rules({ ...withSupplier, html: line('20') })).not.toContain('C4-range');
    expect(rules({ ...withSupplier, html: line('3-5') })).toContain('C4-range');
    const byId = {
      policies: { ...base.policies, suppliers: [{ ...CN, name: 'Outro nome' }] },
      product: { ...base.product, supplierName: 'cn-01' },
    };
    expect(rules({ ...byId, html: line('3-5') })).toContain('C4-range');
    expect(
      rules({ ...withSupplier, html: page({ shippingLine: 'Delivery in a week.' }) }),
    ).not.toContain('C4-missing');
  });

  it('"arrives by" e "next-day" são promessas de data e não passam nem com fornecedor medido', () => {
    expect(
      rules({ ...withSupplier, html: page({ shippingLine: 'Next-day delivery.' }) }),
    ).toContain('C4-range');
    expect(
      rules({ ...withSupplier, html: page({ shippingLine: 'It arrives by Friday.' }) }),
    ).toContain('C4-range');
  });
});

describe('documento nos fatos sustenta a certificação; os fatos substituídos não contam', () => {
  const cert: AuditFact = {
    id: '0197a5c0-0000-7000-8000-000000000999',
    key: 'cert',
    value: 'FCC certified (report 22-117)',
    unit: null,
    class: 'FACT',
    supersededBy: null,
  };

  it('ADR-060 · selo sem documento BLOQUEIA (C8-seal); com o documento nos fatos, passa', () => {
    const html = page({ subheadline: 'A safety tested charger.' });
    const report: AuditFact = {
      ...cert,
      id: '0197a5c0-0000-7000-8000-000000000998',
      value: 'Safety tested (report ST-2026-044)',
    };
    expect(rules({ html })).toContain('C8-seal');
    expect(audit({ html }).verdict).toBe('BLOCK');
    expect(rules({ html, facts: [...base.facts, report] })).not.toContain('C8-seal');
  });

  it('ADR-060 · "no questions asked" na página é C2-returns-terms: a devolução usa as palavras da política', () => {
    const html = page({ subheadline: 'A charger with free returns, no questions asked.' });
    expect(rules({ html })).toContain('C2-returns-terms');
  });

  it('ADR-060 · preço escrito na descrição é C2-price: o preço vive no tema', () => {
    const html = page({ subheadline: 'A charger for $29.99, ready to use.' });
    const issue = audit({ html }).issues.find((i) => i.rule_id === 'C2-price');
    expect(issue?.quote).toBe('$29.99');
    expect(rules({ html: page({ subheadline: 'A charger that is ready to use.' }) })).not.toContain(
      'C2-price',
    );
  });

  it('ADR-060 · subtítulo longo é C9-promise_too_long, com o conserto apontado para a cópia (A3); parágrafo longo, para a página (A4)', () => {
    const long = audit({ html: page({ subheadline: 'It folds. It fits. It rinses fast.' }) });
    const promise = long.issues.find((i) => i.rule_id === 'C9-promise_too_long');
    expect(promise?.location).toBe('promise/p[0]');
    expect(promise?.fix).toContain('page.subheadline');
    expect(long.verdict).toBe('REWORK');
    const dense = audit({
      html: page({ returnsLine: 'One. Two. Three. Four.' }),
    }).issues.find((i) => i.rule_id === 'C9-paragraph_too_long');
    expect(dense?.fix).toContain('<p>');
  });

  it('"FCC certified" passa com o fato e bloqueia sem ele', () => {
    const html = page({ subheadline: 'An FCC certified charger.' });
    expect(rules({ html, facts: [...base.facts, cert] })).not.toContain('C1-cert');
    expect(rules({ html })).toContain('C1-cert');
    expect(audit({ html }).legal_review_suggested).toBe(true);
  });

  it('frase apoiada só por fato que o dono substituiu volta para a cópia (SUPERSEDED)', () => {
    const old = base.facts[0] as AuditFact;
    const facts = base.facts.map((f) =>
      f.id === old.id ? { ...f, supersededBy: '0197a5c0-0000-7000-8000-0000000009aa' } : f,
    );
    const copy = {
      page: {
        benefits: [{ text: 'It measures 12.6 in.', fact_ids: [old.id] }],
        how_it_works: [],
        use_cases: [],
        objections: [],
        faq: [],
      },
    } as never;
    const issue = audit({ facts, copy }).issues.find((i) => i.rule_id === 'C1-claim');
    expect(issue?.evidence).toContain('substituído');
  });
});

describe('sem CopyDoc, a página não pode ser conferida', () => {
  it('vira REWORK pedindo a cópia, em vez de aprovar sem checar as frases', () => {
    const verdict = audit({ copy: null });
    expect(verdict.verdict).toBe('REWORK');
    expect(verdict.issues.map((i) => i.rule_id)).toContain('C1-claim');
  });
});

describe('limites do contrato', () => {
  it('no máximo 60 achados, com os mais graves primeiro, e o veredicto ainda é BLOCK', () => {
    const dirty = Array.from({ length: 80 }, (_, i) => `Only ${i + 1} left`).join('. ');
    const verdict = audit({
      html: page({ subheadline: dirty }),
      product: { ...base.product, inventoryTotal: null },
    });
    expect(verdict.issues.length).toBeLessThanOrEqual(60);
    expect(verdict.verdict).toBe('BLOCK');
    expect(verdict.issues[0]?.severity).toBe('block');
  });

  it('achados repetidos (a mesma frase no mesmo lugar) aparecem uma vez', () => {
    const verdict = audit({ html: page({ subheadline: 'Hurry! Hurry! Hurry!' }) });
    expect(verdict.issues.filter((i) => i.rule_id === 'C3-time')).toHaveLength(1);
  });
});

describe('problema num campo do produto na loja é BLOCK, não REWORK (G-74)', () => {
  // O pipeline não escreve título, fornecedor, tipo nem tags (G-66): reescrever a página não os conserta. `REWORK` giraria três
  // rodadas de agentes sem poder resolver, e a execução acabaria em `rework_limit` sem dizer o que fazer.
  const hype = (field: Partial<typeof base.product>) =>
    audit({ product: { ...base.product, ...field } });

  it('uma tag de exagero na loja bloqueia na hora e diz de quem é o conserto', () => {
    const verdict = hype({ tags: ['kitchen', 'bestseller'] });
    expect(verdict.verdict).toBe('BLOCK');
    const issue = verdict.issues.find((i) => i.location === 'tags[1]');
    expect(issue).toMatchObject({ rule_id: 'C1-hype', severity: 'block', quote: 'bestseller' });
    expect(issue?.fix).toContain('corrija-o na Shopify');
    expect(issue?.fix).toContain('o Alfred não o altera');
  });

  it.each([
    ['o título', { title: 'Best Selling Colander' }, 'title'],
    ['o tipo do produto', { productType: 'Bestseller Kitchen' }, 'product_type'],
  ] as const)('%s com exagero também bloqueia', (_name, field, location) => {
    const verdict = hype(field);
    expect(verdict.verdict).toBe('BLOCK');
    expect(verdict.issues.find((i) => i.location === location)?.severity).toBe('block');
  });

  it('o MESMO exagero no texto da página continua REWORK: o redator consegue tirá-lo', () => {
    const verdict = audit({
      html: page({ subheadline: 'The bestseller colander that collapses to 2 inches.' }),
    });
    expect(verdict.verdict).toBe('REWORK');
    const issue = verdict.issues.find((i) => i.rule_id === 'C1-hype');
    expect(issue?.severity).not.toBe('block');
    expect(issue?.location).not.toMatch(/^(title|vendor|product_type|tags\[)/);
    expect(issue?.fix).not.toContain('corrija-o na Shopify');
  });

  it('um produto sem problema nos campos da loja segue como antes (PASS no caso bom)', () => {
    expect(hype({ tags: ['kitchen', 'new'] }).issues.map((i) => i.location)).not.toEqual(
      expect.arrayContaining(['tags[0]', 'tags[1]']),
    );
  });
});
