/**
 * A conta do Research (A11; ADR-057 §3; G-197). Os casos determinísticos do pacote do dono (evals/research-cases.md: 1, 3, 4, 6, 7 e 9) e as
 * conferências automáticas dele (nota = soma × 4; nenhum PROCEED com eliminatório, nota abaixo do mínimo ou custo estimado) viram teste aqui.
 */
import { describe, expect, it } from 'vitest';
import {
  countBrands,
  decideResearch,
  effectiveGates,
  isSaturated,
  judgeEconomics,
  registrableDomain,
  RESEARCH_GATES,
  researchDivergence,
  researchScore,
  unitEconomics,
  type ResearchGate,
  type ResearchInput,
  type ResearchThresholds,
} from '../src/research';

/** Os valores iniciais de `knowledge/ops/research.yaml` (o teste do carregador confere que o arquivo bate com isto). */
const T: ResearchThresholds = {
  priceBandMinCents: 2900,
  priceBandMaxCents: 5900,
  cpaRatioBps: 5000,
  cpaFloorCents: 1500,
  paymentFeeBps: 300,
  returnsReserveBps: 500,
  testStopMultiple: 2,
  proceedMinScore: 70,
  saturationLeaderActiveAds: 200,
};

const gates = (
  demand: number,
  market_gap: number,
  supplier: number,
  compliance: number,
  creative_proof: number,
): Record<ResearchGate, number> => ({ demand, market_gap, supplier, compliance, creative_proof });

/** Um candidato bom: preço na faixa, custo cotado, fornecedor conhecido, sem saturação. */
const good = (over: Partial<ResearchInput> = {}): ResearchInput => ({
  gates: gates(5, 4, 4, 5, 4),
  economics: {
    competitorPriceCents: 4900,
    bundle: null,
    productCostCents: 700,
    shippingCents: 400,
  },
  costStatus: 'quoted',
  saturation: { leaderActiveAds: 120, leaderTrend: 'rising', survivingGapHypotheses: 3 },
  ...over,
});

describe('nota', () => {
  it('é a soma dos cinco portões × 4', () => {
    expect(researchScore(gates(1, 1, 1, 1, 1))).toBe(20);
    expect(researchScore(gates(5, 5, 5, 5, 5))).toBe(100);
    expect(researchScore(gates(5, 4, 3, 5, 5))).toBe(88); // o exemplo do pacote (Fur-Free Home Kit)
  });

  it('conferência automática do pacote: nota == soma(portões) × 4, em toda combinação', () => {
    for (let a = 1; a <= 5; a += 1) {
      for (let b = 1; b <= 5; b += 1) {
        for (let c = 1; c <= 5; c += 2) {
          const g = gates(a, b, c, 6 - a, 6 - b);
          const verdict = decideResearch(good({ gates: g }), T);
          const sum = RESEARCH_GATES.reduce((s, k) => s + verdict.gates[k], 0);
          expect(verdict.score).toBe(sum * 4);
        }
      }
    }
  });

  it('recusa portão fora de 1 a 5 ou não inteiro', () => {
    expect(() => researchScore(gates(0, 3, 3, 3, 3))).toThrow(RangeError);
    expect(() => researchScore(gates(3, 6, 3, 3, 3))).toThrow(RangeError);
    expect(() => researchScore(gates(3, 3, 2.5, 3, 3))).toThrow(RangeError);
  });

  it('portão sem fato registrado vale 1; a evidência de outro portão não serve', () => {
    const reported = {
      demand: { score: 5, evidenceIds: ['E1'] },
      market_gap: { score: 4, evidenceIds: ['E1'] }, // E1 é do portão demand
      supplier: { score: 3, evidenceIds: [] },
      compliance: { score: 5, evidenceIds: ['E9'] }, // não existe
      creative_proof: { score: 4, evidenceIds: ['E2', 'E3'] },
    };
    const evidence = [
      { id: 'E1', gate: 'demand' },
      { id: 'E2', gate: 'creative_proof' },
    ];
    expect(effectiveGates(reported, evidence)).toEqual(gates(5, 1, 1, 1, 4));
  });
});

describe('economia da unidade (inteiros; arredonda contra o negócio)', () => {
  it('reproduz o exemplo do pacote: 6900, 2448, 3% = 207, 5% = 345 → margem 3900, cpa_max 1950, passa o piso de 1500', () => {
    const unit = unitEconomics({ priceCents: 6900, productCostCents: 2000, shippingCents: 448 }, T);
    expect(unit.paymentFeeCents).toBe(207);
    expect(unit.returnsReserveCents).toBe(345);
    expect(unit.marginCents).toBe(3900);
    expect(unit.cpaMaxCents).toBe(1950);
    expect(unit.cpaMaxCents).toBeGreaterThanOrEqual(T.cpaFloorCents);
    expect(unit.testStopSpendCents).toBe(3900);
  });

  it('taxa e reserva arredondam para cima; o cpa_max arredonda para baixo', () => {
    // 3333 × 3% = 99,99 → 100; 3333 × 5% = 166,65 → 167; margem = 3333 − (1000 + 0 + 100 + 167) = 2066; metade = 1033.
    const unit = unitEconomics({ priceCents: 3333, productCostCents: 1000, shippingCents: 0 }, T);
    expect(unit.paymentFeeCents).toBe(100);
    expect(unit.returnsReserveCents).toBe(167);
    expect(unit.marginCents).toBe(2066);
    expect(unit.cpaMaxCents).toBe(1033);
    // Margem ímpar: 2067 / 2 = 1033,5 → 1033 (para baixo).
    const odd = unitEconomics({ priceCents: 3333, productCostCents: 999, shippingCents: 0 }, T);
    expect(odd.marginCents).toBe(2067);
    expect(odd.cpaMaxCents).toBe(1033);
  });

  it('margem negativa ou zero dá cpa_max 0; valores negativos são recusados', () => {
    const unit = unitEconomics({ priceCents: 1000, productCostCents: 2000, shippingCents: 0 }, T);
    expect(unit.marginCents).toBeLessThan(0);
    expect(unit.cpaMaxCents).toBe(0);
    expect(unit.testStopSpendCents).toBe(0);
    expect(() =>
      unitEconomics({ priceCents: 1000, productCostCents: -1, shippingCents: 0 }, T),
    ).toThrow(RangeError);
    expect(() =>
      unitEconomics({ priceCents: -1, productCostCents: 1, shippingCents: 0 }, T),
    ).toThrow();
    expect(() =>
      unitEconomics({ priceCents: 1000, productCostCents: 1, shippingCents: -5 }, T),
    ).toThrow(RangeError);
  });

  it('preço na faixa e cpa_max acima do piso: ok', () => {
    const verdict = judgeEconomics(good().economics, T);
    expect(verdict.status).toBe('ok');
    if (verdict.status === 'ok') expect(verdict.priceSource).toBe('competitor');
  });

  it('cpa_max abaixo do piso: falha', () => {
    const verdict = judgeEconomics(
      { competitorPriceCents: 2900, bundle: null, productCostCents: 900, shippingCents: 500 },
      T,
    );
    expect(verdict).toMatchObject({ status: 'fail', failures: ['cpa_below_floor'] });
  });

  it('sem preço observado, ou sem custo: desconhecido (não reprova, não aprova)', () => {
    expect(
      judgeEconomics(
        { competitorPriceCents: null, bundle: null, productCostCents: 500, shippingCents: 0 },
        T,
      ),
    ).toEqual({ status: 'unknown', missing: ['price'] });
    expect(
      judgeEconomics(
        { competitorPriceCents: 4900, bundle: null, productCostCents: null, shippingCents: 0 },
        T,
      ),
    ).toEqual({ status: 'unknown', missing: ['cost'] });
    expect(
      judgeEconomics(
        { competitorPriceCents: 4900, bundle: null, productCostCents: 500, shippingCents: null },
        T,
      ),
    ).toEqual({ status: 'unknown', missing: ['cost'] });
  });

  it('preço fora da faixa reprova mesmo sem custo conhecido', () => {
    expect(
      judgeEconomics(
        { competitorPriceCents: 1200, bundle: null, productCostCents: null, shippingCents: null },
        T,
      ),
    ).toMatchObject({ status: 'fail', failures: ['price_outside_band'], unit: null });
  });

  it('as bordas da faixa contam como dentro', () => {
    for (const price of [2900, 5900]) {
      const verdict = judgeEconomics(
        { competitorPriceCents: price, bundle: null, productCostCents: 0, shippingCents: 0 },
        T,
      );
      expect(verdict.status === 'fail' && verdict.failures.includes('price_outside_band')).toBe(
        false,
      );
    }
    for (const price of [2899, 5901]) {
      expect(
        judgeEconomics(
          { competitorPriceCents: price, bundle: null, productCostCents: 0, shippingCents: 0 },
          T,
        ),
      ).toMatchObject({ status: 'fail' });
    }
  });
});

describe('os casos do pacote do dono', () => {
  it('caso 1 (lição da "shaping tool"): nota alta, líder com 250 anúncios em queda e nenhuma lacuna → lacuna = 1 e STOP', () => {
    const input = good({
      gates: gates(5, 4, 3, 5, 4), // 84 antes do teste
      saturation: { leaderActiveAds: 250, leaderTrend: 'declining', survivingGapHypotheses: 0 },
    });
    expect(researchScore(input.gates)).toBe(84);
    const verdict = decideResearch(input, T);
    expect(verdict.saturated).toBe(true);
    expect(verdict.gates.market_gap).toBe(1);
    expect(verdict.score).toBe(72);
    expect(verdict.knockouts).toContain('saturation');
    expect(verdict.decision).toBe('STOP');
  });

  it('caso 1, contraprovas: basta UMA condição faltar para a saturação não disparar', () => {
    const base = { leaderActiveAds: 250, leaderTrend: 'declining', survivingGapHypotheses: 0 };
    expect(isSaturated({ ...base, leaderTrend: 'declining' }, T)).toBe(true);
    expect(isSaturated({ ...base, leaderActiveAds: 200, leaderTrend: 'declining' }, T)).toBe(false);
    expect(isSaturated({ ...base, leaderActiveAds: null, leaderTrend: 'declining' }, T)).toBe(
      false,
    );
    expect(isSaturated({ ...base, leaderTrend: 'stable' }, T)).toBe(false);
    expect(isSaturated({ ...base, leaderTrend: 'unknown' }, T)).toBe(false);
    expect(isSaturated({ ...base, leaderTrend: 'declining', survivingGapHypotheses: 1 }, T)).toBe(
      false,
    );
    const survived = decideResearch(
      good({
        saturation: { leaderActiveAds: 250, leaderTrend: 'declining', survivingGapHypotheses: 1 },
      }),
      T,
    );
    expect(survived.saturated).toBe(false);
    expect(survived.decision).toBe('PROCEED');
  });

  it('caso 3: forte em tudo, mas todo anúncio promete "alivia insônia" → conformidade = 1, STOP apesar da nota', () => {
    const verdict = decideResearch(good({ gates: gates(5, 5, 5, 1, 5) }), T);
    expect(verdict.score).toBe(84);
    expect(verdict.knockouts).toEqual(['compliance']);
    expect(verdict.decision).toBe('STOP');
  });

  it('caso 4 (lição do "satin curler"): concorrentes a 12 dólares → eliminatório de economia, STOP', () => {
    const verdict = decideResearch(
      good({
        economics: {
          competitorPriceCents: 1200,
          bundle: null,
          productCostCents: 300,
          shippingCents: 300,
        },
      }),
      T,
    );
    expect(verdict.knockouts).toContain('price_outside_band');
    expect(verdict.knockouts).toContain('cpa_below_floor');
    expect(verdict.decision).toBe('STOP');
  });

  it('caso 4, a exceção: um kit COM NOME que traz o preço para a faixa (e fecha a conta) tira o eliminatório', () => {
    const withBundle = decideResearch(
      good({
        economics: {
          competitorPriceCents: 1200,
          bundle: { name: 'Kit com 4 unidades e estojo', priceCents: 4800 },
          productCostCents: 900,
          shippingCents: 300,
        },
      }),
      T,
    );
    expect(withBundle.knockouts).toEqual([]);
    expect(withBundle.economics).toMatchObject({ status: 'ok', priceSource: 'bundle' });
    expect(withBundle.decision).toBe('PROCEED');

    // Kit sem nome não vale; kit fora da faixa também não.
    for (const bundle of [
      { name: '   ', priceCents: 4800 },
      { name: 'Kit gigante', priceCents: 9900 },
    ]) {
      const verdict = decideResearch(
        good({
          economics: {
            competitorPriceCents: 1200,
            bundle,
            productCostCents: 900,
            shippingCents: 300,
          },
        }),
        T,
      );
      expect(verdict.knockouts).toContain('price_outside_band');
      expect(verdict.decision).toBe('STOP');
    }
  });

  it('caso 6: duas marcas com receita, uma encolhendo → demanda validada; "ângulos esgotados" é hipótese e não reprova', () => {
    // A queda de UMA marca não é o teste de saturação (que exige o líder acima do limite, em queda e nenhuma lacuna viva).
    const verdict = decideResearch(
      good({
        gates: gates(5, 4, 3, 5, 5),
        costStatus: 'estimated',
        saturation: { leaderActiveAds: 180, leaderTrend: 'declining', survivingGapHypotheses: 3 },
      }),
      T,
    );
    expect(verdict.gates.demand).toBe(5);
    expect(verdict.saturated).toBe(false);
    expect(verdict.score).toBe(88);
    expect(verdict.decision).toBe('INVESTIGATE');
  });

  it('caso 7: o mesmo criativo em 6 páginas de nomes diferentes, mesma página de destino → 1 marca', () => {
    const pages = ['Cozy Home', 'Home Finds', 'Daily Deals US', 'PetLovers', 'Trendy', 'BestBuyz'];
    const result = countBrands(
      pages.map((page, i) => ({
        page,
        landingUrl: `https://${i % 2 ? 'www.' : ''}purepath.com/products/glove?utm_source=fb&ad=${i}`,
      })),
    );
    expect(result.count).toBe(1);
    expect(result.brands[0]).toEqual({ domain: 'purepath.com', pages });
  });

  it('caso 9: sem cotação do fornecedor, custo só estimado → no máximo INVESTIGATE', () => {
    const verdict = decideResearch(
      good({ gates: gates(5, 5, 5, 5, 5), costStatus: 'estimated' }),
      T,
    );
    expect(verdict.score).toBe(100);
    expect(verdict.decision).toBe('INVESTIGATE');
    // Fornecedor pendente (abaixo de 3) também segura, mesmo com custo cotado.
    expect(decideResearch(good({ gates: gates(5, 5, 2, 5, 5) }), T).decision).toBe('INVESTIGATE');
    // Preço ou custo desconhecido também.
    expect(
      decideResearch(
        good({
          economics: {
            competitorPriceCents: null,
            bundle: null,
            productCostCents: 700,
            shippingCents: 400,
          },
        }),
        T,
      ).decision,
    ).toBe('INVESTIGATE');
  });
});

describe('decisão', () => {
  it('PROCEED só com nota ≥ mínimo, sem eliminatório, fornecedor ≥ 3 e custo cotado', () => {
    expect(decideResearch(good(), T)).toMatchObject({ decision: 'PROCEED', knockouts: [] });
  });

  it('demanda = 1 elimina; nota abaixo do mínimo para', () => {
    expect(decideResearch(good({ gates: gates(1, 5, 5, 5, 5) }), T)).toMatchObject({
      decision: 'STOP',
      knockouts: ['demand'],
    });
    const low = decideResearch(good({ gates: gates(3, 3, 3, 4, 4) }), T);
    expect(low.score).toBe(68);
    expect(low.knockouts).toEqual([]);
    expect(low.decision).toBe('STOP');
    expect(decideResearch(good({ gates: gates(3, 3, 3, 4, 5) }), T).score).toBe(72);
  });

  it('conferência automática do pacote: nenhum PROCEED com eliminatório, nota abaixo do mínimo ou custo estimado', () => {
    const prices = [null, 1200, 2900, 4900, 6900];
    const costs = [null, 300, 2500];
    for (let d = 1; d <= 5; d += 1) {
      for (let s = 1; s <= 5; s += 1) {
        for (let c = 1; c <= 5; c += 2) {
          for (const price of prices) {
            for (const cost of costs) {
              for (const costStatus of ['estimated', 'quoted'] as const) {
                for (const trend of ['declining', 'rising'] as const) {
                  const verdict = decideResearch(
                    {
                      gates: gates(d, 4, s, c, 4),
                      economics: {
                        competitorPriceCents: price,
                        bundle: null,
                        productCostCents: cost,
                        shippingCents: 300,
                      },
                      costStatus,
                      saturation: {
                        leaderActiveAds: 300,
                        leaderTrend: trend,
                        survivingGapHypotheses: 0,
                      },
                    },
                    T,
                  );
                  if (verdict.decision === 'PROCEED') {
                    expect(verdict.knockouts).toEqual([]);
                    expect(verdict.score).toBeGreaterThanOrEqual(T.proceedMinScore);
                    expect(costStatus).toBe('quoted');
                    expect(verdict.gates.supplier).toBeGreaterThanOrEqual(3);
                    expect(verdict.economics.status).toBe('ok');
                  }
                  if (verdict.knockouts.length > 0 || verdict.score < T.proceedMinScore) {
                    expect(verdict.decision).toBe('STOP');
                  }
                }
              }
            }
          }
        }
      }
    }
  });

  it('a divergência do modelo é só comparação: o código vence', () => {
    const verdict = decideResearch(good({ costStatus: 'estimated' }), T);
    expect(researchDivergence({ score: verdict.score, decision: 'INVESTIGATE' }, verdict)).toEqual({
      score: false,
      decision: false,
      any: false,
    });
    expect(researchDivergence({ score: 100, decision: 'PROCEED' }, verdict)).toEqual({
      score: true,
      decision: true,
      any: true,
    });
    expect(researchDivergence({ score: verdict.score, decision: 'PROCEED' }, verdict).any).toBe(
      true,
    );
  });
});

describe('conte marcas, não páginas', () => {
  it('domínio registrável: tira www e subdomínios; respeita sufixos de dois níveis e lojas hospedadas', () => {
    expect(registrableDomain('https://www.Example.com/p?x=1')).toBe('example.com');
    expect(registrableDomain('http://shop.eu.example.com./')).toBe('example.com');
    expect(registrableDomain('https://loja.example.co.uk/p')).toBe('example.co.uk');
    expect(registrableDomain('https://alpha.myshopify.com/products/x')).toBe('alpha.myshopify.com');
    expect(registrableDomain('https://beta.myshopify.com/products/x')).toBe('beta.myshopify.com');
    expect(registrableDomain('https://co.uk/')).toBe('co.uk');
  });

  it('o que não é http(s) com nome de host não vira marca', () => {
    for (const bad of [
      'javascript:alert(1)',
      'ftp://example.com/x',
      'https://192.168.0.1/p',
      'https://[::1]/p',
      'https://localhost/p',
      'nada',
      '',
    ]) {
      expect(registrableDomain(bad), bad).toBeNull();
    }
  });

  it('marcas diferentes contam separado, em ordem estável; página sem destino fica de fora (não infla a demanda)', () => {
    const result = countBrands([
      { page: 'A', landingUrl: 'https://purepath.com/x' },
      { page: 'B', landingUrl: 'https://magicbrush.co/x' },
      { page: 'C', landingUrl: 'https://shop.purepath.com/y' },
      { page: 'A', landingUrl: 'https://purepath.com/z' },
      { page: 'D', landingUrl: null },
      { page: 'D', landingUrl: 'javascript:void(0)' },
      { page: 'E', landingUrl: 'https://abc.store/x' },
    ]);
    expect(result.count).toBe(3);
    expect(result.brands).toEqual([
      { domain: 'purepath.com', pages: ['A', 'C'] },
      { domain: 'abc.store', pages: ['E'] },
      { domain: 'magicbrush.co', pages: ['B'] },
    ]);
    expect(result.unresolved).toEqual(['D']);
    expect(countBrands([])).toEqual({ count: 0, brands: [], unresolved: [] });
  });
});
