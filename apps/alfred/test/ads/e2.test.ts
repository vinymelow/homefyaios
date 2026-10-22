/**
 * O E2 (T-602; ADR-047 ponto 6; Blueprint §9.1): margem, CPA e ROAS de equilíbrio e o envelope de orçamento, em inteiros (INV-010). Faltou dado,
 * nenhum teste nasce (INV-011). O exemplo é o da skill `budget-envelope` (preço US$ 29,90; produto + frete US$ 9,40; taxas US$ 1,17; reembolsos US$ 0,90).
 */
import { describe, expect, it } from 'vitest';
import {
  bpsOfCents,
  computeE2,
  computeEnvelope,
  E2_FIELD_LABEL,
  planFitsAccountCap,
  type E2Inputs,
  type EnvelopeInputs,
} from '../../src/ads/e2';

const EXAMPLE: E2Inputs = {
  priceCents: 2990,
  unitCostCents: 640,
  shippingCostCents: 300, // 9,40 de produto + frete
  paymentFeeBps: 290, // 2,9% de 29,90 = 0,867 → 0,87 (para cima), + 0,30 fixo = 1,17
  paymentFeeFixedCents: 30,
  returnsAllowanceBps: 300, // 3% de 29,90 = 0,897 → 0,90
  taxesBps: 0,
};

const ok = (r: ReturnType<typeof computeE2>) => {
  if (r.status !== 'ok') throw new Error(`esperava ok, veio ${r.status}`);
  return r;
};

describe('computeE2', () => {
  it('o exemplo da skill: margem US$ 18,43, CPA de equilíbrio 1843 e ROAS 1,623 (arredondado para cima)', () => {
    const r = ok(computeE2(EXAMPLE));
    expect(r.contributionMarginCents).toBe(1843);
    expect(r.breakevenCpaCents).toBe(1843);
    expect(r.breakevenRoasMilli).toBe(1623); // 2990 ÷ 1843 = 1,6223… arredondado PARA CIMA (1,623)
    expect(r.marginBps).toBe(6163); // 1843 ÷ 2990
  });

  it('todo custo arredonda para cima: a margem nunca sai maior do que é', () => {
    expect(bpsOfCents(2990, 290)).toBe(87);
    expect(bpsOfCents(1, 1)).toBe(1);
    expect(bpsOfCents(0, 500)).toBe(0);
    // 1% de 3,33 = 0,0333 → 1 centavo
    expect(bpsOfCents(333, 100)).toBe(4);
  });

  it('faltou qualquer dado: `missing` com os campos e nenhum número (INV-011)', () => {
    for (const field of Object.keys(EXAMPLE) as (keyof E2Inputs)[]) {
      const r = computeE2({ ...EXAMPLE, [field]: null });
      expect(r, field).toEqual({ status: 'missing', missing: [field] });
    }
    const all = computeE2({
      priceCents: null,
      unitCostCents: null,
      shippingCostCents: null,
      paymentFeeBps: null,
      paymentFeeFixedCents: null,
      returnsAllowanceBps: null,
      taxesBps: null,
    });
    expect(all.status === 'missing' && all.missing).toHaveLength(7);
    expect(Object.keys(E2_FIELD_LABEL)).toHaveLength(7); // todo campo tem a sua frase
  });

  it('preço zero, negativo ou fracionário não é dado: missing', () => {
    expect(computeE2({ ...EXAMPLE, priceCents: 0 })).toEqual({
      status: 'missing',
      missing: ['priceCents'],
    });
    expect(computeE2({ ...EXAMPLE, priceCents: -5 }).status).toBe('missing');
    expect(computeE2({ ...EXAMPLE, priceCents: 29.9 }).status).toBe('missing');
  });

  it('a venda que não deixa margem não tem CPA que feche a conta', () => {
    const r = computeE2({ ...EXAMPLE, unitCostCents: 2500 });
    expect(r).toMatchObject({ status: 'no_margin', priceCents: 2990 });
    expect(r.status === 'no_margin' && r.contributionMarginCents).toBeLessThanOrEqual(0);
  });

  it('é determinística: a mesma entrada dá sempre a mesma saída', () => {
    expect(computeE2(EXAMPLE)).toEqual(computeE2({ ...EXAMPLE }));
  });
});

describe('computeEnvelope', () => {
  const e2 = ok(computeE2(EXAMPLE));
  const base: EnvelopeInputs = {
    e2,
    targetCpaRatioBps: 7000,
    maxTestBudgetPerConceptCapCents: 7500,
    testWindowDays: 5,
    minDailyBudgetPerAdsetCents: 1000,
    dailyAccountCapCents: 50_000,
    testBudgetBreakevenMultiple: 3,
    cpmMultiplierMilli: 1000,
  };

  it('o exemplo da skill: alvo US$ 12,90; teste até US$ 55,29 (3 × equilíbrio, abaixo do teto de US$ 75); US$ 11 por dia', () => {
    const r = computeEnvelope(base);
    expect(r).toMatchObject({
      status: 'ok',
      breakevenCpaCents: 1843,
      targetCpaCents: 1290,
      maxTestBudgetPerConceptCents: 5529,
      dailyPerConceptCents: 1100,
      dailyAccountCapCents: 50_000,
      peakExceedsBreakeven: false,
    });
  });

  it('o teto do dono vence quando é menor que 3 × equilíbrio', () => {
    const r = computeEnvelope({ ...base, maxTestBudgetPerConceptCapCents: 3000 });
    expect(r).toMatchObject({ maxTestBudgetPerConceptCents: 3000, dailyPerConceptCents: 1000 }); // 600 → piso de US$ 10
  });

  it('o diário arredonda PARA BAIXO: diário × janela nunca passa do máximo do dono (US$ 50 em 3 dias = US$ 16, não 17)', () => {
    const r = computeEnvelope({
      ...base,
      maxTestBudgetPerConceptCapCents: 5000,
      testWindowDays: 3,
    });
    expect(r.status === 'ok' && r.dailyPerConceptCents).toBe(1600); // ⌊5000 ÷ 3⌋ = 1666 → US$ 16
    expect(r.status === 'ok' && r.dailyPerConceptCents * 3).toBeLessThanOrEqual(5000);
  });

  it('o orçamento diário nunca fica abaixo do piso do conjunto', () => {
    const r = computeEnvelope({ ...base, minDailyBudgetPerAdsetCents: 2000 });
    expect(r.status === 'ok' && r.dailyPerConceptCents).toBe(2000);
  });

  it('na alta do CPM (×1,3) o CPA esperado sobe; se passa do equilíbrio, avisa', () => {
    const r = computeEnvelope({ ...base, cpmMultiplierMilli: 1300 });
    expect(r.status === 'ok' && r.expectedPeakCpaCents).toBe(1677); // 1290 × 1,3
    expect(r.status === 'ok' && r.peakExceedsBreakeven).toBe(false);
    const tight = computeEnvelope({ ...base, targetCpaRatioBps: 10_000, cpmMultiplierMilli: 1300 });
    expect(tight.status === 'ok' && tight.peakExceedsBreakeven).toBe(true);
  });

  it('parâmetro que o dono não definiu: `missing`, sem número (D-18: nenhum múltiplo é inventado)', () => {
    for (const field of [
      'targetCpaRatioBps',
      'maxTestBudgetPerConceptCapCents',
      'testWindowDays',
      'minDailyBudgetPerAdsetCents',
      'dailyAccountCapCents',
      'testBudgetBreakevenMultiple',
    ] as const) {
      expect(computeEnvelope({ ...base, [field]: null }), field).toEqual({
        status: 'missing',
        missing: [field],
      });
    }
    expect(computeEnvelope({ ...base, testWindowDays: 0 }).status).toBe('missing');
  });
});

describe('planFitsAccountCap', () => {
  it('soma os orçamentos diários e diz quanto passou do teto da conta', () => {
    expect(planFitsAccountCap([1100, 1100, 3000], 6000)).toEqual({
      fits: true,
      totalCents: 5200,
      overCents: 0,
    });
    expect(planFitsAccountCap([4000, 3000], 6000)).toEqual({
      fits: false,
      totalCents: 7000,
      overCents: 1000,
    });
    expect(planFitsAccountCap([], 6000)).toEqual({ fits: true, totalCents: 0, overCents: 0 });
  });
});
