/**
 * A regra teste→escala em função pura (M12; ADR-055 §5; T-1210): sem os três parâmetros nenhum veredicto; com eles, decide por CPA ou ROAS só
 * quando a janela passou e há dado bastante. Inteiros só (INV-010).
 */
import { describe, expect, it } from 'vitest';
import { cpaOf, roasMilliOf, testVerdict, type TestMeasured } from '../../src/ads/test-verdict';

const measured = (over: Partial<TestMeasured> = {}): TestMeasured => ({
  spendCents: 4_000,
  purchases: 4,
  revenueCents: 12_000,
  spendDays: 5,
  elapsedDays: 5,
  ...over,
});

describe('regra teste→escala (pura)', () => {
  it('sem qualquer parâmetro: nenhum veredicto, motivo params_missing (INV-011)', () => {
    const r = testVerdict({ windowDays: null, dailyBudgetCents: null, cutoff: null }, measured());
    expect(r.verdict).toBeNull();
    expect(r.reason).toBe('params_missing');
    // os números medidos saem mesmo sem veredicto (vão para o cartão)
    expect(r.cpaCents).toBe(1_000);
    expect(r.roasMilli).toBe(3_000);
  });

  it('falta um parâmetro só (o corte): ainda params_missing', () => {
    const r = testVerdict({ windowDays: 3, dailyBudgetCents: 5_000, cutoff: null }, measured());
    expect(r.verdict).toBeNull();
    expect(r.reason).toBe('params_missing');
  });

  it('janela ainda aberta: KEEP_TESTING/window_open', () => {
    const r = testVerdict(
      { windowDays: 5, dailyBudgetCents: 5_000, cutoff: { metric: 'cpa', value: 2_000 } },
      measured({ elapsedDays: 3 }),
    );
    expect(r.verdict).toBe('KEEP_TESTING');
    expect(r.reason).toBe('window_open');
  });

  it('janela passou mas sem dia fechado com gasto: KEEP_TESTING/insufficient_data', () => {
    const r = testVerdict(
      { windowDays: 3, dailyBudgetCents: 5_000, cutoff: { metric: 'cpa', value: 2_000 } },
      measured({ elapsedDays: 5, spendDays: 0, spendCents: 0, purchases: 0, revenueCents: 0 }),
    );
    expect(r.verdict).toBe('KEEP_TESTING');
    expect(r.reason).toBe('insufficient_data');
  });

  it('CPA no corte ou abaixo: SCALE_CANDIDATE', () => {
    const r = testVerdict(
      { windowDays: 3, dailyBudgetCents: 5_000, cutoff: { metric: 'cpa', value: 1_000 } },
      measured({ spendCents: 4_000, purchases: 4 }), // CPA 10,00
    );
    expect(r.verdict).toBe('SCALE_CANDIDATE');
    expect(r.cpaCents).toBe(1_000);
  });

  it('CPA acima do corte: PAUSE_AND_NEXT', () => {
    const r = testVerdict(
      { windowDays: 3, dailyBudgetCents: 5_000, cutoff: { metric: 'cpa', value: 900 } },
      measured({ spendCents: 4_000, purchases: 4 }),
    );
    expect(r.verdict).toBe('PAUSE_AND_NEXT');
  });

  it('gastou a janela sem nenhuma compra: PAUSE_AND_NEXT (CPA não existe)', () => {
    const r = testVerdict(
      { windowDays: 3, dailyBudgetCents: 5_000, cutoff: { metric: 'cpa', value: 5_000 } },
      measured({ purchases: 0, revenueCents: 0 }),
    );
    expect(r.verdict).toBe('PAUSE_AND_NEXT');
    expect(r.cpaCents).toBeNull();
  });

  it('ROAS no corte ou acima: SCALE_CANDIDATE', () => {
    const r = testVerdict(
      { windowDays: 3, dailyBudgetCents: 5_000, cutoff: { metric: 'roas', value: 2_000 } },
      measured({ spendCents: 4_000, revenueCents: 12_000 }), // ROAS 3,0×
    );
    expect(r.verdict).toBe('SCALE_CANDIDATE');
    expect(r.roasMilli).toBe(3_000);
  });

  it('ROAS abaixo do corte: PAUSE_AND_NEXT', () => {
    const r = testVerdict(
      { windowDays: 3, dailyBudgetCents: 5_000, cutoff: { metric: 'roas', value: 4_000 } },
      measured({ spendCents: 4_000, revenueCents: 12_000 }),
    );
    expect(r.verdict).toBe('PAUSE_AND_NEXT');
  });

  it('CPA e ROAS: inteiros, arredondamento para cima/baixo (INV-010)', () => {
    expect(cpaOf(1_000, 3)).toBe(334); // ⌈1000/3⌉
    expect(cpaOf(1_000, 0)).toBeNull();
    expect(roasMilliOf(1_000, 3)).toBe(333_333); // ⌊1000*1000/3⌋
    expect(roasMilliOf(1_000, 0)).toBeNull();
  });
});
