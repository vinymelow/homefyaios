import { describe, expect, it } from 'vitest';
import {
  addCents,
  applyBps,
  bps,
  cents,
  centsToMicroUsd,
  divRound,
  formatUsd,
  microUsd,
  microUsdToCents,
  mulCents,
  parseUsd,
  percentToBps,
  ratio,
  subCents,
  sumCents,
  ValidationError,
  ZERO,
  type RoundMode,
} from '../src';

const code = (fn: () => unknown): string => {
  try {
    fn();
  } catch (e) {
    return e instanceof ValidationError ? e.code : `outro erro: ${String(e)}`;
  }
  return 'não lançou';
};

describe('INV-010 — construtores de inteiros seguros', () => {
  it('aceita inteiros seguros, inclusive negativos e zero', () => {
    expect(cents(1234)).toBe(1234);
    expect(cents(-5)).toBe(-5);
    expect(ZERO).toBe(0);
    expect(microUsd(42)).toBe(42);
    expect(bps(2000)).toBe(2000);
  });

  it.each([1.5, Number.NaN, Number.POSITIVE_INFINITY, 2 ** 53, -(2 ** 53)])(
    'rejeita %s',
    (value) => {
      expect(code(() => cents(value))).toBe('money.not_safe_integer');
    },
  );

  it('o mesmo vale para micro-dólares e pontos-base', () => {
    expect(code(() => microUsd(0.1))).toBe('money.not_safe_integer');
    expect(code(() => bps(0.5))).toBe('money.not_safe_integer');
  });
});

describe('INV-010 — aritmética de centavos', () => {
  it('soma, subtrai e multiplica sem float', () => {
    expect(addCents(cents(10), cents(20))).toBe(30);
    expect(subCents(cents(10), cents(25))).toBe(-15);
    expect(mulCents(cents(333), 3)).toBe(999);
  });

  it('o clássico 0,10 + 0,20 dá exatamente 0,30', () => {
    expect(addCents(cents(10), cents(20))).toBe(cents(30));
    expect(0.1 + 0.2).not.toBe(0.3); // por isso não usamos float
  });

  it('multiplicador fracionário é rejeitado', () => {
    expect(code(() => mulCents(cents(100), 1.5))).toBe('money.not_safe_integer');
  });

  it('sumCents soma listas, aceita lista vazia e acusa estouro', () => {
    expect(sumCents([])).toBe(0);
    expect(sumCents([cents(1), cents(2), cents(-1)])).toBe(2);
    expect(code(() => sumCents([cents(Number.MAX_SAFE_INTEGER), cents(1)]))).toBe(
      'money.not_safe_integer',
    );
  });
});

describe('INV-010 — divisão com arredondamento explícito', () => {
  // [numerador, denominador, floor, ceil, half_up]
  const table: [bigint, bigint, bigint, bigint, bigint][] = [
    [6n, 3n, 2n, 2n, 2n], // exato
    [7n, 2n, 3n, 4n, 4n], // 3,5 → empate para longe do zero
    [-7n, 2n, -4n, -3n, -4n], // −3,5
    [7n, 3n, 2n, 3n, 2n], // 2,33
    [-7n, 3n, -3n, -2n, -2n], // −2,33
    [8n, 3n, 2n, 3n, 3n], // 2,67
    [-8n, 3n, -3n, -2n, -3n], // −2,67
    [0n, 5n, 0n, 0n, 0n],
  ];

  it.each(table)('%s ÷ %s', (num, den, floor, ceil, halfUp) => {
    expect(divRound(num, den, 'floor')).toBe(floor);
    expect(divRound(num, den, 'ceil')).toBe(ceil);
    expect(divRound(num, den, 'half_up')).toBe(halfUp);
  });

  it('rejeita divisor zero ou negativo', () => {
    expect(code(() => divRound(1n, 0n, 'floor'))).toBe('money.bad_divisor');
    expect(code(() => divRound(1n, -3n, 'floor'))).toBe('money.bad_divisor');
  });

  it('falha alto com um modo de arredondamento desconhecido', () => {
    expect(() => divRound(1n, 2n, 'banker' as unknown as RoundMode)).toThrow(/inesperado/);
  });
});

describe('INV-010 — pontos-base e percentuais', () => {
  it('converte percentuais em pontos-base', () => {
    expect(percentToBps(20)).toBe(2000);
    expect(percentToBps(12.5)).toBe(1250);
    expect(percentToBps(0)).toBe(0);
    expect(percentToBps(250)).toBe(25_000);
  });

  it('tolera o ruído de float de 0.1 + 0.2 e rejeita mais de duas casas', () => {
    expect(percentToBps(0.1 + 0.2)).toBe(30);
    expect(code(() => percentToBps(12.345))).toBe('money.bad_percent');
    expect(code(() => percentToBps(Number.NaN))).toBe('money.bad_percent');
    expect(code(() => percentToBps(Number.POSITIVE_INFINITY))).toBe('money.bad_percent');
  });

  it('applyBps: +20% sobre o orçamento de US$ 30,00 vira US$ 36,00 (cartão #214 do Anexo E)', () => {
    const budget = cents(3000);
    expect(addCents(budget, applyBps(budget, percentToBps(20), 'half_up'))).toBe(3600);
  });

  it('applyBps respeita o modo de arredondamento', () => {
    // 15% de US$ 0,33 = 4,95 centavos
    expect(applyBps(cents(33), bps(1500), 'floor')).toBe(4);
    expect(applyBps(cents(33), bps(1500), 'ceil')).toBe(5);
    expect(applyBps(cents(33), bps(1500), 'half_up')).toBe(5);
    expect(applyBps(cents(-33), bps(1500), 'half_up')).toBe(-5);
  });

  it('multiplica em bigint: não perde precisão em valores grandes', () => {
    // 9e15 centavos × 5000 pontos-base: o produto intermediário (4,5e19) excede 2^53
    expect(applyBps(cents(9_000_000_000_000_000), bps(5000), 'floor')).toBe(4_500_000_000_000_000);
  });

  it('acusa estouro do resultado', () => {
    expect(code(() => applyBps(cents(Number.MAX_SAFE_INTEGER), bps(20_000), 'floor'))).toBe(
      'money.overflow',
    );
    expect(code(() => applyBps(cents(-Number.MAX_SAFE_INTEGER), bps(20_000), 'floor'))).toBe(
      'money.overflow',
    );
  });
});

describe('INV-010 — razão (ROAS e CPA de equilíbrio)', () => {
  it('ROAS de equilíbrio = preço ÷ margem (exemplo do Blueprint §9.1: 40 ÷ 21,10)', () => {
    expect(ratio(cents(4000), cents(2110))).toBeCloseTo(1.8957, 4);
  });

  it('rejeita denominador zero', () => {
    expect(code(() => ratio(cents(1), ZERO))).toBe('money.division_by_zero');
  });
});

describe('INV-010 — custo de IA em micro-dólares', () => {
  it('converte para centavos com o modo pedido', () => {
    // 12 345 µUS$ = 1,2345 centavos
    expect(microUsdToCents(microUsd(12_345), 'floor')).toBe(1);
    expect(microUsdToCents(microUsd(12_345), 'ceil')).toBe(2);
    expect(microUsdToCents(microUsd(15_000), 'half_up')).toBe(2);
    expect(microUsdToCents(microUsd(0), 'half_up')).toBe(0);
  });

  it('converte centavos em micro-dólares e acusa estouro', () => {
    expect(centsToMicroUsd(cents(1))).toBe(10_000);
    expect(centsToMicroUsd(cents(-3))).toBe(-30_000);
    expect(code(() => centsToMicroUsd(cents(1_000_000_000_000)))).toBe('money.overflow');
  });
});

describe('INV-010 — formatação em dólares', () => {
  it.each([
    [0, 'US$ 0,00'],
    [5, 'US$ 0,05'],
    [123_456, 'US$ 1.234,56'],
    [100_000_000, 'US$ 1.000.000,00'],
    [-2110, '-US$ 21,10'],
  ])('pt-BR: %s centavos → %s', (value, expected) => {
    expect(formatUsd(cents(value))).toBe(expected);
  });

  it.each([
    [123_456, '$1,234.56'],
    [-2110, '-$21.10'],
    [7, '$0.07'],
  ])('en-US: %s centavos → %s', (value, expected) => {
    expect(formatUsd(cents(value), 'en-US')).toBe(expected);
  });
});

describe('INV-010 — leitura de dólares', () => {
  it.each([
    ['12.34', 1234],
    ['12', 1200],
    ['12.5', 1250],
    ['0.05', 5],
    ['-0.5', -50],
    ['  7.00 ', 700],
    ['0', 0],
  ])('"%s" → %s centavos', (input, expected) => {
    expect(parseUsd(input)).toBe(expected);
  });

  it.each(['', 'abc', '12,34', '$12.34', '1.234', '1e3', '--1', '.5', '1.'])(
    'rejeita "%s"',
    (input) => {
      expect(code(() => parseUsd(input))).toBe('money.invalid_format');
    },
  );

  it('acusa valor fora do intervalo seguro', () => {
    expect(code(() => parseUsd('99999999999999999999.99'))).toBe('money.overflow');
  });

  it('ida e volta: formatar e ler devolvem o mesmo valor', () => {
    for (const n of [0, 1, 99, 100, 123_456, -2110]) {
      const text = formatUsd(cents(n), 'en-US').replace(/[$,]/g, '');
      expect(parseUsd(text)).toBe(n);
    }
  });
});
