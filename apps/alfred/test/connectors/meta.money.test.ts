/** Dinheiro da Meta em inteiros (INV-010): texto decimal da plataforma ↔ centavos, sem `float`. */
import { describe, expect, it } from 'vitest';
import { centsToDecimal, decimalToCents, decimalToMilli } from '../../src/connectors/meta/money';

describe('decimalToCents', () => {
  it.each([
    ['27.65', 'up', 2765],
    ['27', 'up', 2700],
    ['0.5', 'up', 50],
    ['27.651', 'up', 2766], // custo arredonda para cima
    ['27.651', 'down', 2765], // receita arredonda para baixo
    ['27.650', 'up', 2765],
    ['0.001', 'up', 1],
    ['1234567.89', 'up', 123456789],
  ] as const)('%s (%s) → %i', (text, rounding, cents) => {
    expect(decimalToCents(text, rounding)).toBe(cents);
  });

  it.each(['', 'abc', '-1', '1,5', '1e3', '1.2.3', ' ', '99999999999999.99'])(
    'recusa %j',
    (text) => {
      expect(decimalToCents(text)).toBeNull();
    },
  );

  it('não sofre do 0,1 + 0,2 do float', () => {
    expect(decimalToCents('0.29')).toBe(29);
    expect(decimalToCents('1.15')).toBe(115);
    expect(decimalToCents('4.35')).toBe(435);
  });
});

describe('centsToDecimal', () => {
  it.each([
    [0, '0.00'],
    [5, '0.05'],
    [2765, '27.65'],
    [123456789, '1234567.89'],
  ])('%i → %s', (cents, text) => expect(centsToDecimal(cents)).toBe(text));

  it('recusa decimal, negativo e infinito', () => {
    expect(() => centsToDecimal(27.65)).toThrow();
    expect(() => centsToDecimal(-1)).toThrow();
    expect(() => centsToDecimal(Number.POSITIVE_INFINITY)).toThrow();
  });

  it('ida e volta', () => {
    for (const cents of [1, 99, 100, 101, 2765, 999_999]) {
      expect(decimalToCents(centsToDecimal(cents))).toBe(cents);
    }
  });
});

describe('decimalToMilli', () => {
  it.each([
    ['1.42', 1420],
    ['1', 1000],
    ['0.5', 500],
    ['2.7189', 2718], // para baixo
  ])('%s → %i', (text, milli) => expect(decimalToMilli(text)).toBe(milli));
  it('recusa lixo', () => expect(decimalToMilli('x')).toBeNull());
});
