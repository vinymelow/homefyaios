/**
 * A margem de contribuição da semana (T-711; skill `weekly-retro`; G-177): inteiros em centavos, custo arredondado para cima e, faltando dado,
 * nenhum número (INV-010, INV-011). Função pura, sem banco.
 */
import { describe, expect, it } from 'vitest';
import { computeWeekMargin, type WeekMarginInput } from '../../src/insights/week-margin';

const P1 = '0197a5c0-0000-7000-8000-0000000000a1';
const P2 = '0197a5c0-0000-7000-8000-0000000000a2';

const base = (): WeekMarginInput => ({
  orders: [
    { totalCents: 4998, lines: [{ productId: P1, quantity: 2, unitPriceCents: 2499 }] },
    { totalCents: 1999, lines: [{ productId: P2, quantity: 1, unitPriceCents: 1999 }] },
  ],
  refundsCents: 1000,
  products: new Map([
    [P1, { unitCostCents: 800, shippingCostCents: 300 }],
    [P2, { unitCostCents: 500, shippingCostCents: 250 }],
  ]),
  economics: { paymentFeeBps: 290, paymentFeeFixedCents: 30, taxesBps: 0 },
  adSpendCents: 2000,
  openAdDays: 0,
});

describe('computeWeekMargin', () => {
  it('fecha a conta em centavos inteiros, com custo e taxa arredondados para cima', () => {
    const r = computeWeekMargin(base());
    if (r.status !== 'ok') throw new Error('esperava ok');
    // receita: 4998 + 1999 − reembolso 1000
    expect(r.revenueCents).toBe(5997);
    expect(r.units).toBe(3);
    expect(r.cogsCents).toBe(2 * 800 + 500);
    expect(r.shippingCents).toBe(2 * 300 + 250);
    // taxas: ceil(4998×2,9%)=145 +30, ceil(1999×2,9%)=58 +30
    expect(r.feesCents).toBe(145 + 30 + 58 + 30);
    expect(r.contributionCents).toBe(
      r.revenueCents - r.cogsCents - r.shippingCents - r.feesCents - r.adSpendCents,
    );
    expect(Number.isInteger(r.contributionCents)).toBe(true);
    expect(r.merMilli).toBe(Math.trunc((5997 * 1000) / 2000));
    expect(r.contributionBps).toBe(Math.trunc((r.contributionCents * 10_000) / r.revenueCents));
  });

  it('inclui os impostos sobre a venda quando o dono os definiu (como o E2)', () => {
    const input = base();
    input.economics = { ...input.economics, taxesBps: 500 };
    const r = computeWeekMargin(input);
    const without = computeWeekMargin(base());
    if (r.status !== 'ok' || without.status !== 'ok') throw new Error('esperava ok');
    expect(r.feesCents - without.feesCents).toBe(250 + 100); // ceil(4998×5%)=250, ceil(1999×5%)=100
  });

  it('sem pedido, a semana é só gasto de anúncio e não exige taxa nenhuma', () => {
    const r = computeWeekMargin({
      ...base(),
      orders: [],
      refundsCents: 0,
      economics: { paymentFeeBps: null, paymentFeeFixedCents: null, taxesBps: null },
    });
    expect(r).toMatchObject({
      status: 'ok',
      revenueCents: 0,
      contributionCents: -2000,
      contributionBps: 0,
      merMilli: 0,
    });
  });

  it('sem gasto de anúncio o MER é nulo (não divide por zero)', () => {
    const r = computeWeekMargin({ ...base(), adSpendCents: 0 });
    if (r.status !== 'ok') throw new Error('esperava ok');
    expect(r.merMilli).toBeNull();
  });

  it('falta taxa, custo ou frete: nenhum número, e diz o que falta (INV-011)', () => {
    const noFee = base();
    noFee.economics = { paymentFeeBps: null, paymentFeeFixedCents: 30, taxesBps: 0 };
    expect(computeWeekMargin(noFee)).toEqual({
      status: 'missing',
      missing: ['ads.economics.payment_fee_bps'],
    });

    const noCost = base();
    noCost.products = new Map([
      [P1, { unitCostCents: null, shippingCostCents: 300 }],
      [P2, { unitCostCents: 500, shippingCostCents: null }],
    ]);
    expect(computeWeekMargin(noCost)).toEqual({
      status: 'missing',
      missing: [`product.shipping_cost:${P2}`, `product.unit_cost:${P1}`],
    });
  });

  it('variante que não está no espelho do catálogo: falta dado, não vira custo zero', () => {
    const input = base();
    input.orders = [
      { totalCents: 1000, lines: [{ productId: null, quantity: 1, unitPriceCents: 1000 }] },
    ];
    expect(computeWeekMargin(input)).toEqual({
      status: 'missing',
      missing: ['product.unknown_variant'],
    });
  });

  it('a margem pode ser negativa e o resultado diz isso em pontos-base', () => {
    const r = computeWeekMargin({ ...base(), adSpendCents: 9000 });
    if (r.status !== 'ok') throw new Error('esperava ok');
    expect(r.contributionCents).toBeLessThan(0);
    expect(r.contributionBps).toBeLessThan(0);
  });

  it('repassa quantos dias de anúncio ainda estavam abertos', () => {
    const r = computeWeekMargin({ ...base(), openAdDays: 2 });
    if (r.status !== 'ok') throw new Error('esperava ok');
    expect(r.openAdDays).toBe(2);
  });
});
