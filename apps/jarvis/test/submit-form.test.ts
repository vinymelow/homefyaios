import { ProductRewriteRequest, ProductSubmitRequest } from '@homefy/contracts';
import { describe, expect, it } from 'vitest';
import {
  buildRewriteRequest,
  buildSubmitRequest,
  canRewrite,
  centsToInput,
  EMPTY_FIELDS,
  fieldsFromProduct,
  parseMoneyInput,
} from '../lib/submit-form';

describe('parseMoneyInput (dinheiro vira centavos inteiros, INV-010)', () => {
  it.each([
    ['', null],
    ['   ', null],
    ['7', 700],
    ['7,45', 745],
    ['7.45', 745],
    ['7,5', 750],
    ['US$ 12,30', 1230],
    ['$3', 300],
    ['0', 0],
  ])('"%s" vira %s', (text, cents) => {
    expect(parseMoneyInput(text)).toEqual({ ok: true, cents });
  });

  it.each(['abc', '7,455', '7.', '-3', '1e3', '1.234,56', '7 reais'])('"%s" é recusado', (text) => {
    expect(parseMoneyInput(text)).toEqual({ ok: false });
  });

  it('nunca passa por ponto flutuante: 0,07 + 0,01 não vira 0,08000000000000001', () => {
    expect(parseMoneyInput('0,07')).toEqual({ ok: true, cents: 7 });
    expect(parseMoneyInput('19,99')).toEqual({ ok: true, cents: 1999 });
  });
});

const valid = {
  ...EMPTY_FIELDS,
  sourceUrl: 'https://supplier.example/item/organizer',
  supplier: 'CJ',
};

describe('buildSubmitRequest', () => {
  it('só o link e o fornecedor bastam: o custo vazio vira null (o produto fica marcado, §13.2)', () => {
    const built = buildSubmitRequest(valid);
    expect(built.ok).toBe(true);
    if (!built.ok) return;
    expect(built.body).toMatchObject({
      sourceUrl: 'https://supplier.example/item/organizer',
      supplier: 'CJ',
      market: 'US',
      unitCostCents: null,
      shippingCostCents: null,
      regulated: false,
    });
    // O que o formulário monta é exatamente o que a API aceita (o mesmo contrato).
    expect(ProductSubmitRequest.safeParse(built.body).success).toBe(true);
  });

  it('custo e frete em dólar viram centavos; mercado vira maiúsculas; campos opcionais vazios somem do corpo', () => {
    const built = buildSubmitRequest({
      ...valid,
      market: 'us',
      unitCost: '7,45',
      shippingCost: '2,10',
      title: '  Organizador  ',
      category: 'home-organization',
      notes: ' herói do Q4 ',
      regulated: true,
    });
    expect(built.ok).toBe(true);
    if (!built.ok) return;
    expect(built.body).toEqual({
      sourceUrl: 'https://supplier.example/item/organizer',
      supplier: 'CJ',
      market: 'US',
      unitCostCents: 745,
      shippingCostCents: 210,
      notes: 'herói do Q4',
      title: 'Organizador',
      category: 'home-organization',
      regulated: true,
    });
    expect(ProductSubmitRequest.safeParse(built.body).success).toBe(true);
    expect(buildSubmitRequest(valid).ok && 'title' in (buildSubmitRequest(valid) as never)).toBe(
      false,
    );
  });

  it.each([
    ['sem link', { sourceUrl: '' }, 'sourceUrl'],
    ['link sem esquema', { sourceUrl: 'supplier.example/item' }, 'sourceUrl'],
    ['link javascript:', { sourceUrl: 'javascript:alert(1)' }, 'sourceUrl'],
    ['link ftp', { sourceUrl: 'ftp://supplier.example/x' }, 'sourceUrl'],
    ['sem fornecedor', { supplier: '  ' }, 'supplier'],
    ['fornecedor enorme', { supplier: 'x'.repeat(81) }, 'supplier'],
    ['mercado curto', { market: 'U' }, 'market'],
    ['custo inválido', { unitCost: 'abc' }, 'unitCost'],
    ['frete inválido', { shippingCost: '2,111' }, 'shippingCost'],
    ['nome enorme', { title: 'x'.repeat(201) }, 'title'],
    ['categoria enorme', { category: 'x'.repeat(81) }, 'category'],
    ['notas enormes', { notes: 'x'.repeat(2001) }, 'notes'],
  ] as const)('%s: mostra o erro no campo certo e não monta o corpo', (_name, over, field) => {
    const built = buildSubmitRequest({ ...valid, ...over });
    expect(built.ok).toBe(false);
    if (built.ok) return;
    expect(built.errors[field]).toEqual(expect.any(String));
  });

  it('vários erros aparecem de uma vez', () => {
    const built = buildSubmitRequest({ ...EMPTY_FIELDS });
    expect(built.ok).toBe(false);
    if (!built.ok) expect(Object.keys(built.errors).sort()).toEqual(['sourceUrl', 'supplier']);
  });
});

describe('buildRewriteRequest (reescrever a página de um produto que já está na loja, G-63)', () => {
  it('é o mesmo formulário sem o nome: o corpo nunca leva `title`, mesmo se o campo vier preenchido', () => {
    const built = buildRewriteRequest({ ...valid, title: 'Outro nome', unitCost: '7,45' });
    expect(built.ok).toBe(true);
    if (!built.ok) return;
    expect(built.body).not.toHaveProperty('title');
    expect(built.body).toMatchObject({ unitCostCents: 745, supplier: 'CJ' });
    // O que o formulário monta é exatamente o que a rota de reescrever aceita (o mesmo contrato).
    expect(ProductRewriteRequest.safeParse(built.body).success).toBe(true);
  });

  it('os mesmos erros de campo valem (link, fornecedor, dinheiro)', () => {
    const built = buildRewriteRequest({ ...EMPTY_FIELDS, unitCost: 'abc' });
    expect(built.ok).toBe(false);
    if (!built.ok) {
      expect(Object.keys(built.errors).sort()).toEqual(['sourceUrl', 'supplier', 'unitCost']);
    }
  });
});

describe('centsToInput (centavos inteiros como o dono digita, INV-010)', () => {
  it.each([
    [null, ''],
    [0, '0,00'],
    [5, '0,05'],
    [100, '1,00'],
    [745, '7,45'],
    [210, '2,10'],
    [123456, '1234,56'],
  ])('%s vira "%s"', (cents, text) => {
    expect(centsToInput(cents)).toBe(text);
  });

  it('o que sai volta igual quando o dono reenvia sem mexer (ida e volta sem perda)', () => {
    for (const cents of [0, 1, 99, 100, 745, 1999, 123456, 9_999_999]) {
      expect(parseMoneyInput(centsToInput(cents))).toEqual({ ok: true, cents });
    }
  });
});

describe('fieldsFromProduct (o formulário vem preenchido com o que a tela já sabe)', () => {
  const known = {
    sourceUrl: 'https://supplier.example/item/x',
    market: 'US',
    unitCostCents: 745,
    shippingCostCents: null,
    category: 'cozinha',
    regulated: true,
  };

  it('traz link, mercado, custos, categoria e restrição; o fornecedor, o nome e as notas ficam vazios', () => {
    expect(fieldsFromProduct(known)).toEqual({
      ...EMPTY_FIELDS,
      sourceUrl: 'https://supplier.example/item/x',
      market: 'US',
      unitCost: '7,45',
      shippingCost: '',
      category: 'cozinha',
      regulated: true,
    });
  });

  it('produto sem nada do dono: campos vazios, mercado do produto', () => {
    expect(
      fieldsFromProduct({
        sourceUrl: null,
        market: 'US',
        unitCostCents: null,
        shippingCostCents: null,
        category: null,
        regulated: false,
      }),
    ).toEqual(EMPTY_FIELDS);
  });
});

describe('canRewrite (quando a tela oferece "Reescrever a página")', () => {
  const inStore = { shopifyStatus: 'DRAFT', removed: false } as const;

  it.each(['INTAKE', 'BLOCKED'] as const)('estágio %s e na loja: sim', (stage) => {
    expect(canRewrite({ stage, ...inStore })).toBe(true);
  });

  it.each(['SUBMITTED', 'COPY', 'PAGE_BUILD', 'STAGED', 'PUBLISHED', 'TESTING', 'KILLED'] as const)(
    'estágio %s: não',
    (stage) => {
      expect(canRewrite({ stage, ...inStore })).toBe(false);
    },
  );

  it('produto removido da loja ou que não está nela: não', () => {
    expect(canRewrite({ stage: 'INTAKE', shopifyStatus: 'DRAFT', removed: true })).toBe(false);
    expect(canRewrite({ stage: 'INTAKE', shopifyStatus: null, removed: false })).toBe(false);
  });
});
