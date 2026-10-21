/**
 * O E1 em modo sombra (M6; ADR-047 pontos 1 e 7): máquina de estados pura sobre os números do conjunto. Os limiares destes testes são
 * VALORES DE TESTE, escolhidos aqui só para provar a máquina: o produto não tem nenhum (D-18), e sem parâmetro a regra fica inativa (INV-011).
 */
import { describe, expect, it } from 'vitest';
import {
  E1_PARAM_KEY,
  evaluateAdset,
  totalsOf,
  type E1Day,
  type E1Input,
  type E1Params,
} from '../../src/ads/e1';

const NO_PARAMS: E1Params = {
  killNoPurchaseBps: null,
  killCpaOverBps: null,
  killCpaMinSpendBps: null,
  scaleCandidateCpaBps: null,
  scaleCandidateMinPurchases: null,
  scaleCandidateMinDays: null,
  scaleStepBps: null,
  scaleMinHoursBetweenSteps: null,
  fatigueCtrDropBps: null,
  fatigueMinImpressions: null,
  trackingDivergenceMaxBps: null,
  dailyAccountCapCents: null,
};

// Valores de teste (os do Blueprint §9.3 como exemplo): 2× sem compra, 1,5× depois de 3×, candidato 0,8× com 5 compras em 3 dias, +20% a cada 48 h.
const TEST_PARAMS: E1Params = {
  killNoPurchaseBps: 20_000,
  killCpaOverBps: 15_000,
  killCpaMinSpendBps: 30_000,
  scaleCandidateCpaBps: 8_000,
  scaleCandidateMinPurchases: 5,
  scaleCandidateMinDays: 3,
  scaleStepBps: 2_000,
  scaleMinHoursBetweenSteps: 48,
  fatigueCtrDropBps: 3_000,
  fatigueMinImpressions: 1_000,
  trackingDivergenceMaxBps: 2_500,
  dailyAccountCapCents: 5_000,
};

const BE = 1843; // CPA de equilíbrio do exemplo da skill budget-envelope

const day = (label: string, over: Partial<E1Day> = {}): E1Day => ({
  dayLabel: label,
  closed: true,
  spendCents: 0,
  impressions: 0,
  clicks: 0,
  purchases: 0,
  revenueCents: 0,
  frequencyMilli: 1000,
  ...over,
});

const input = (over: Partial<E1Input> = {}): E1Input => ({
  budgetCents: 1500,
  previousState: null,
  breakevenCpaCents: BE,
  marginMissing: [],
  stockOk: true,
  days: [],
  stale: false,
  trackingDivergenceBps: 500,
  hoursSinceLastScaleStep: null,
  agreedScaleSteps: 0,
  accountCommittedBudgetCents: 1500,
  today: '2026-10-21',
  stepBucket: 100,
  params: TEST_PARAMS,
  ...over,
});

const rules = (r: ReturnType<typeof evaluateAdset>): string[] => r.firings.map((f) => f.rule);

describe('totais', () => {
  it('só dias fechados contam; o dia aberto (parcial) fica de fora', () => {
    const totals = totalsOf([
      day('a', { spendCents: 1000, purchases: 1 }),
      day('b', { spendCents: 500, purchases: 0 }),
      day('c', { closed: false, spendCents: 9999, purchases: 9 }),
    ]);
    expect(totals).toMatchObject({ spendCents: 1500, purchases: 1, spendDays: 2 });
  });
});

describe('TEST e LEARN', () => {
  it('sem gasto: TEST, sem nada a dizer', () => {
    expect(evaluateAdset(input())).toMatchObject({ state: 'TEST', firings: [], held: [] });
  });
  it('com gasto abaixo de qualquer limite: LEARN', () => {
    const r = evaluateAdset(input({ days: [day('a', { spendCents: 1000 })] }));
    expect(r.state).toBe('LEARN');
    expect(r.firings).toEqual([]);
  });
});

describe('matar sem compra (kill.no_purchase)', () => {
  const limit = Math.ceil((BE * 20_000) / 10_000); // 3686

  it('gasto no limite e nenhuma compra: pausaria, com os números', () => {
    const r = evaluateAdset(input({ days: [day('a', { spendCents: limit })] }));
    expect(r.state).toBe('KILL');
    expect(r.firings).toEqual([
      expect.objectContaining({
        rule: 'kill.no_purchase',
        action: 'pause',
        toState: 'KILL',
        facts: { spendCents: limit, purchases: 0, limitCents: limit, breakevenCpaCents: BE },
      }),
    ]);
    expect(r.firings[0]?.summary).toBe(
      'Pausaria o conjunto: US$ 36,86 gastos e nenhuma compra (limite US$ 36,86).',
    );
  });

  it('um centavo abaixo do limite não mata', () => {
    expect(evaluateAdset(input({ days: [day('a', { spendCents: limit - 1 })] })).state).toBe(
      'LEARN',
    );
  });

  it('com uma compra não é "sem compra"', () => {
    expect(
      evaluateAdset(
        input({ days: [day('a', { spendCents: limit * 2, purchases: 1 })] }),
      ).firings.map((f) => f.rule),
    ).not.toContain('kill.no_purchase');
  });

  it('o dia ABERTO não conta: gasto parcial de hoje não mata', () => {
    const r = evaluateAdset(input({ days: [day('a', { closed: false, spendCents: limit * 3 })] }));
    expect(r.state).toBe('LEARN');
  });

  it('só dispara na MUDANÇA de estado: já em KILL não repete', () => {
    const r = evaluateAdset(
      input({ previousState: 'KILL', days: [day('a', { spendCents: limit })] }),
    );
    expect(r.state).toBe('KILL');
    expect(r.firings).toEqual([]);
  });

  it('sem o limiar do dono a regra fica INATIVA e diz qual chave falta (nunca usa número inventado)', () => {
    const r = evaluateAdset(
      input({
        params: { ...TEST_PARAMS, killNoPurchaseBps: null },
        days: [day('a', { spendCents: 999_999 })],
      }),
    );
    expect(r.state).toBe('LEARN');
    expect(r.inactive).toContainEqual({
      rule: 'kill.no_purchase',
      missing: ['ads.rule.kill_no_purchase_bps'],
    });
  });
});

describe('matar por CPA (kill.cpa_over)', () => {
  it('depois de gastar o mínimo, CPA acima do limite: pausaria', () => {
    const minSpend = Math.ceil((BE * 30_000) / 10_000); // 5529
    const limit = Math.ceil((BE * 15_000) / 10_000); // 2765
    const r = evaluateAdset(input({ days: [day('a', { spendCents: minSpend, purchases: 1 })] }));
    // CPA = 5529 > 2765
    expect(r.state).toBe('KILL');
    expect(r.firings[0]).toMatchObject({
      rule: 'kill.cpa_over',
      facts: { spendCents: minSpend, purchases: 1, cpaCents: minSpend, limitCents: limit },
    });
  });

  it('antes do gasto mínimo não julga, mesmo com CPA alto', () => {
    const r = evaluateAdset(input({ days: [day('a', { spendCents: 5000, purchases: 1 })] }));
    expect(r.state).toBe('LEARN');
  });

  it('CPA dentro do limite não mata', () => {
    const r = evaluateAdset(input({ days: [day('a', { spendCents: 6000, purchases: 3 })] })); // CPA 2000 ≤ 2765
    expect(r.state).toBe('LEARN');
  });

  it('o CPA arredonda para cima (a conta não sai mais barata do que é)', () => {
    // 5530 gastos, 2 compras → 2765 exato (não mata); 5531 → ⌈2765,5⌉ = 2766 > 2765 (mata)
    expect(
      evaluateAdset(input({ days: [day('a', { spendCents: 5530, purchases: 2 })] })).state,
    ).toBe('LEARN');
    expect(
      evaluateAdset(input({ days: [day('a', { spendCents: 5531, purchases: 2 })] })).state,
    ).toBe('KILL');
  });

  it('inativa e lista os DOIS limiares que faltam', () => {
    const r = evaluateAdset(
      input({
        params: { ...TEST_PARAMS, killCpaOverBps: null, killCpaMinSpendBps: null },
        days: [day('a', { spendCents: 9999, purchases: 1 })],
      }),
    );
    expect(r.inactive).toContainEqual({
      rule: 'kill.cpa_over',
      missing: ['ads.rule.kill_cpa_over_bps', 'ads.rule.kill_cpa_min_spend_bps'],
    });
  });
});

describe('sem margem (E2 faltando dado): sem teste, sem regra de dinheiro (Blueprint §9.1)', () => {
  it('as quatro regras que dependem do equilíbrio ficam inativas e dizem o que falta', () => {
    const r = evaluateAdset(
      input({
        breakevenCpaCents: null,
        marginMissing: ['product.unit_cost', 'ads.economics.taxes_bps'],
        days: [day('a', { spendCents: 999_999 })],
      }),
    );
    expect(r.state).toBe('LEARN');
    expect(r.firings).toEqual([]);
    expect(r.inactive.map((i) => i.rule)).toEqual([
      'kill.no_purchase',
      'kill.cpa_over',
      'learn.min_purchases',
      'scale.step',
    ]);
    expect(
      r.inactive.every((i) => i.missing.join() === 'product.unit_cost,ads.economics.taxes_bps'),
    ).toBe(true);
  });
});

describe('estoque (stock.paused)', () => {
  it('produto sem estoque com anúncio no ar: pausaria, sem precisar de nenhum limiar', () => {
    const r = evaluateAdset(input({ stockOk: false, params: NO_PARAMS, breakevenCpaCents: null }));
    expect(r.state).toBe('PAUSED_STOCK');
    expect(r.firings).toEqual([
      expect.objectContaining({ rule: 'stock.paused', action: 'pause', toState: 'PAUSED_STOCK' }),
    ]);
    expect(r.inactive).toEqual([]);
  });
  it('não repete enquanto o estado não muda; estoque desconhecido (sem produto) não dispara', () => {
    expect(evaluateAdset(input({ stockOk: false, previousState: 'PAUSED_STOCK' })).firings).toEqual(
      [],
    );
    expect(evaluateAdset(input({ stockOk: null })).state).toBe('TEST');
  });
});

describe('fadiga (fatigue.ctr_drop)', () => {
  const days = [
    day('a', { impressions: 10_000, clicks: 200, frequencyMilli: 1100 }), // CTR 200 bps (pico)
    day('b', { impressions: 10_000, clicks: 180, frequencyMilli: 1300 }),
    day('c', { impressions: 10_000, clicks: 130, frequencyMilli: 1700 }), // 130 ≤ 200×0,7 = 140 e frequência subiu
  ];

  it('CTR caiu 30% do pico e a frequência subiu: pediria criativo novo (e não mexe em orçamento)', () => {
    const r = evaluateAdset(input({ days: days.map((d) => ({ ...d, spendCents: 500 })) }));
    expect(r.state).toBe('FATIGUE');
    expect(r.firings).toEqual([
      expect.objectContaining({
        rule: 'fatigue.ctr_drop',
        action: 'request_creative',
        facts: {
          peakCtrBps: 200,
          lastCtrBps: 130,
          peakFrequencyMilli: 1100,
          lastFrequencyMilli: 1700,
        },
      }),
    ]);
  });

  it('CTR caiu mas a frequência NÃO subiu: não é fadiga', () => {
    const flat = days.map((d) => ({ ...d, frequencyMilli: 1100, spendCents: 500 }));
    expect(evaluateAdset(input({ days: flat })).state).toBe('LEARN');
  });

  it('dia com poucas impressões não conta para o pico nem para o último', () => {
    const thin = [
      ...days,
      day('d', { impressions: 50, clicks: 0, frequencyMilli: 3000, spendCents: 5 }),
    ];
    expect(
      evaluateAdset(input({ days: thin.map((d) => ({ ...d, spendCents: d.spendCents || 500 })) }))
        .state,
    ).toBe('FATIGUE');
  });

  it('só um dia que conta: nada a comparar', () => {
    expect(evaluateAdset(input({ days: [days[0] as E1Day] })).state).not.toBe('FATIGUE');
  });

  it('inativa sem os limiares', () => {
    const r = evaluateAdset(input({ params: { ...TEST_PARAMS, fatigueCtrDropBps: null }, days }));
    expect(r.inactive).toContainEqual({
      rule: 'fatigue.ctr_drop',
      missing: ['ads.rule.fatigue_ctr_drop_bps'],
    });
  });
});

describe('candidato a escalar e passo de escala', () => {
  // 5 compras em 3 dias a CPA 1400 (≤ 0,8 × 1843 = 1474)
  const good = [
    day('a', { spendCents: 2800, purchases: 2 }),
    day('b', { spendCents: 2100, purchases: 1 }),
    day('c', { spendCents: 2100, purchases: 2 }),
  ];

  it('vira candidato e propõe promover; o passo de escala sai junto quando tudo confere', () => {
    const r = evaluateAdset(input({ days: good }));
    expect(r.state).toBe('SCALE_CANDIDATE');
    expect(rules(r)).toEqual(['learn.min_purchases', 'scale.step']);
    expect(r.firings[1]).toMatchObject({
      action: 'scale_up',
      facts: { fromBudgetCents: 1500, toBudgetCents: 1800, stepBps: 2000, purchases: 5 },
      windowKey: 'step:100',
    });
    expect(r.firings[1]?.summary).toBe(
      'Aumentaria a verba diária de US$ 15,00 para US$ 18,00 (+20%).',
    );
  });

  it('já candidato: não promove de novo, só o passo', () => {
    expect(rules(evaluateAdset(input({ days: good, previousState: 'SCALE_CANDIDATE' })))).toEqual([
      'scale.step',
    ]);
  });

  it('o dono já aprovou um passo: o estado é SCALE', () => {
    expect(
      evaluateAdset(input({ days: good, previousState: 'SCALE', agreedScaleSteps: 1 })).state,
    ).toBe('SCALE');
  });

  it.each([
    [
      'poucas compras',
      [
        day('a', { spendCents: 2800, purchases: 2 }),
        day('b', { spendCents: 2100, purchases: 1 }),
        day('c', { spendCents: 2100, purchases: 1 }),
      ],
    ],
    [
      'poucos dias',
      [day('a', { spendCents: 5000, purchases: 3 }), day('b', { spendCents: 4000, purchases: 3 })],
    ],
    [
      'CPA acima de 0,8×',
      [
        day('a', { spendCents: 3000, purchases: 2 }),
        day('b', { spendCents: 3000, purchases: 2 }),
        day('c', { spendCents: 3000, purchases: 1 }),
      ],
    ],
  ])('%s: continua aprendendo', (_name, days) => {
    expect(evaluateAdset(input({ days })).state).toBe('LEARN');
  });

  it('SEM ESCALA sem dado fresco, sem rastreio legível, na espera entre passos, sem verba e com a conta no teto (cada um segura, e diz por quê)', () => {
    const base = { days: good, previousState: 'SCALE_CANDIDATE' as const };
    expect(evaluateAdset(input({ ...base, stale: true })).held).toEqual(['stale_data']);
    expect(evaluateAdset(input({ ...base, trackingDivergenceBps: null })).held).toEqual([
      'tracking_unreadable',
    ]);
    expect(evaluateAdset(input({ ...base, hoursSinceLastScaleStep: 47 })).held).toEqual([
      'cooldown',
    ]);
    expect(evaluateAdset(input({ ...base, budgetCents: null })).held).toEqual(['no_budget']);
    // a conta comprometeu US$ 47,01 de US$ 50,00 e o passo custa mais US$ 3,00: estoura o teto em 1 centavo e só pausas passam
    expect(evaluateAdset(input({ ...base, accountCommittedBudgetCents: 4701 })).held).toEqual([
      'cap_reached',
    ]);
    // no limite exato (US$ 47,00 + 3,00 = US$ 50,00) ainda cabe
    expect(rules(evaluateAdset(input({ ...base, accountCommittedBudgetCents: 4700 })))).toEqual([
      'scale.step',
    ]);
    for (const held of [
      { stale: true },
      { trackingDivergenceBps: null },
      { hoursSinceLastScaleStep: 47 },
      { accountCommittedBudgetCents: 4701 },
    ]) {
      expect(rules(evaluateAdset(input({ ...base, ...held })))).not.toContain('scale.step');
    }
    // 48 h depois, passa
    expect(rules(evaluateAdset(input({ ...base, hoursSinceLastScaleStep: 48 })))).toEqual([
      'scale.step',
    ]);
  });

  it('divergência de rastreio acima do limite: não escala e propõe conferir o rastreio (Blueprint §9.4)', () => {
    const r = evaluateAdset(
      input({ days: good, previousState: 'SCALE_CANDIDATE', trackingDivergenceBps: 2501 }),
    );
    expect(rules(r)).toEqual(['scale.blocked_divergence']);
    expect(r.firings[0]).toMatchObject({
      action: 'check_tracking',
      facts: { divergenceBps: 2501, limitBps: 2500 },
    });
    expect(r.held).toEqual(['tracking_diverges']);
    expect(
      rules(
        evaluateAdset(
          input({ days: good, previousState: 'SCALE_CANDIDATE', trackingDivergenceBps: 2500 }),
        ),
      ),
    ).toEqual(['scale.step']);
  });

  it('o orçamento novo arredonda para cima e a chave do passo muda com o balde de tempo', () => {
    const r = evaluateAdset(
      input({ days: good, previousState: 'SCALE_CANDIDATE', budgetCents: 1501, stepBucket: 101 }),
    );
    expect(r.firings[0]).toMatchObject({ windowKey: 'step:101', facts: { toBudgetCents: 1802 } }); // ⌈1501 × 1,2⌉ = 1802
  });

  it('sem os limiares da escala: inativa e lista quais (nunca escala por palpite)', () => {
    const r = evaluateAdset(
      input({
        days: good,
        previousState: 'SCALE_CANDIDATE',
        params: { ...TEST_PARAMS, scaleStepBps: null, trackingDivergenceMaxBps: null },
      }),
    );
    expect(rules(r)).toEqual([]);
    expect(r.inactive).toContainEqual({
      rule: 'scale.step',
      missing: ['ads.rule.scale_step_bps', 'ads.rule.tracking_divergence_max_bps'],
    });
  });

  it('sem os limiares do candidato: nunca vira candidato', () => {
    const r = evaluateAdset(
      input({ days: good, params: { ...TEST_PARAMS, scaleCandidateMinDays: null } }),
    );
    expect(r.state).toBe('LEARN');
    expect(r.inactive).toContainEqual({
      rule: 'learn.min_purchases',
      missing: ['ads.rule.scale_candidate_min_days'],
    });
  });
});

describe('prioridade e parâmetros', () => {
  it('estoque vence matar, e matar vence fadiga e escala', () => {
    const bad = [
      day('a', { spendCents: 99_999, purchases: 0, impressions: 10_000, clicks: 10 }),
      day('b', { spendCents: 1, impressions: 10_000, clicks: 1, frequencyMilli: 9000 }),
    ];
    expect(evaluateAdset(input({ stockOk: false, days: bad })).state).toBe('PAUSED_STOCK');
    expect(evaluateAdset(input({ days: bad })).state).toBe('KILL');
  });

  it('com TODOS os limiares ausentes o E1 não dispara nada além do estoque: o estado mais alto é LEARN', () => {
    const r = evaluateAdset(
      input({
        params: NO_PARAMS,
        days: [day('a', { spendCents: 999_999, purchases: 0, impressions: 9999, clicks: 1 })],
      }),
    );
    expect(r.state).toBe('LEARN');
    expect(r.firings).toEqual([]);
    expect(r.inactive.map((i) => i.rule).sort()).toEqual([
      'fatigue.ctr_drop',
      'kill.cpa_over',
      'kill.no_purchase',
      'learn.min_purchases',
    ]);
  });

  it('cada limiar tem uma chave de `limits` própria e única', () => {
    const keys = Object.values(E1_PARAM_KEY);
    expect(new Set(keys).size).toBe(keys.length);
    // os onze limiares das regras e o teto diário da conta (que o dono também usa no envelope)
    expect(keys.filter((k) => k.startsWith('ads.rule.'))).toHaveLength(11);
    expect(keys).toContain('ads.daily_spend_cap_cents');
  });
});
