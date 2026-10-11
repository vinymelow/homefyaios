import { ProductSubmitRequest } from '@homefy/contracts';
import { describe, expect, it } from 'vitest';
import { buildSubmitRequest, EMPTY_FIELDS, parseMoneyInput } from '../lib/submit-form';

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
