import { describe, expect, it } from 'vitest';
import { age, remaining } from '../lib/countdown';

const NOW = Date.parse('2026-10-10T12:00:00.000Z');
const at = (ms: number) => new Date(NOW + ms).toISOString();
const MIN = 60_000;
const HOUR = 60 * MIN;
const DAY = 24 * HOUR;

describe('remaining (a contagem regressiva do prazo do cartão)', () => {
  it.each([
    [2 * DAY + 4 * HOUR + 30 * MIN, 'faltam 2 d 4 h', false],
    [3 * HOUR + 12 * MIN, 'faltam 3 h 12 min', false],
    [1 * HOUR + 59 * MIN, 'faltam 1 h 59 min', true],
    [12 * MIN, 'faltam 12 min', true],
    [40_000, 'falta menos de 1 min', true],
  ])('faltando %i ms diz "%s" (urgente: %s)', (ms, text, urgent) => {
    expect(remaining(at(ms), NOW)).toMatchObject({ expired: false, text, urgent });
  });

  it('exatamente duas horas ainda não é urgente; um milissegundo antes é', () => {
    expect(remaining(at(2 * HOUR), NOW).urgent).toBe(false);
    expect(remaining(at(2 * HOUR - 1), NOW).urgent).toBe(true);
  });

  it('no instante do prazo e depois dele o cartão venceu (e nada acontece, INV-011)', () => {
    expect(remaining(at(0), NOW)).toMatchObject({ expired: true, text: 'venceu', urgent: false });
    expect(remaining(at(-5 * MIN), NOW)).toMatchObject({ expired: true, text: 'venceu' });
  });
});

describe('age (há quanto tempo o cartão mais antigo espera)', () => {
  it.each([
    [-3 * DAY, 'há 3 d'],
    [-5 * HOUR - 20 * MIN, 'há 5 h'],
    [-12 * MIN, 'há 12 min'],
    [-20_000, 'agora há pouco'],
    [10_000, 'agora há pouco'], // relógio adiantado: nunca "há -1 min"
  ])('%i ms de diferença diz "%s"', (ms, text) => {
    expect(age(at(ms), NOW)).toBe(text);
  });
});
