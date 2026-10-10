import { describe, expect, it } from 'vitest';
import { compare, isLimitRef, matches } from '../src';

describe('matches (curinga de tipo de ação)', () => {
  it('casa exato, por prefixo e por sufixo, e só com um ou mais caracteres', () => {
    expect(matches('ads.pause', 'ads.pause')).toBe(true);
    expect(matches('ads.pause', 'ads.pause_all')).toBe(false);
    expect(matches('ads.*', 'ads.pause')).toBe(true);
    expect(matches('ads.*', 'ads.budget.change')).toBe(true);
    expect(matches('ads.*', 'ads.')).toBe(false);
    expect(matches('ads.*', 'adsx.pause')).toBe(false);
    expect(matches('*.delete', 'data.delete')).toBe(true);
    expect(matches('*.delete_*', 'products.delete_all')).toBe(true);
    expect(matches('*.delete_*', 'products.delete')).toBe(false);
  });

  it('o ponto e os demais símbolos de regex são literais', () => {
    expect(matches('a.b', 'axb')).toBe(false);
    expect(matches('a+b', 'a+b')).toBe(true);
    expect(matches('a(b)', 'a(b)')).toBe(true);
  });

  it('o mesmo padrão em chamadas seguidas dá o mesmo resultado (cache)', () => {
    for (let i = 0; i < 3; i += 1) expect(matches('shopify.*', 'shopify.publish_page')).toBe(true);
  });
});

describe('compare', () => {
  it('eq e neq, no mesmo tipo', () => {
    expect(compare('eq', 'PASS', 'PASS')).toBe(true);
    expect(compare('eq', 'PASS', 'BLOCK')).toBe(false);
    expect(compare('eq', 1, '1')).toBe(false);
    expect(compare('eq', null, null)).toBe(true);
    expect(compare('neq', 'PASS', 'BLOCK')).toBe(true);
    expect(compare('neq', 'PASS', 'PASS')).toBe(false);
    expect(compare('neq', 1, '1')).toBe(false); // tipos diferentes nunca "são diferentes o bastante" para liberar
  });

  it('ordem só entre números', () => {
    expect(compare('lt', 1, 2)).toBe(true);
    expect(compare('lt', 2, 2)).toBe(false);
    expect(compare('lte', 2, 2)).toBe(true);
    expect(compare('gt', 3, 2)).toBe(true);
    expect(compare('gt', 2, 2)).toBe(false);
    expect(compare('gte', 2, 2)).toBe(true);
    for (const op of ['lt', 'lte', 'gt', 'gte'] as const) {
      expect(compare(op, '1', 2), op).toBe(false);
      expect(compare(op, 1, '2'), op).toBe(false);
      expect(compare(op, true, 1), op).toBe(false);
    }
  });

  it('in exige lista; valor de lista com outro operador nunca vale', () => {
    expect(compare('in', 'a', ['a', 'b'])).toBe(true);
    expect(compare('in', 'c', ['a', 'b'])).toBe(false);
    expect(compare('in', 'a', 'a')).toBe(false);
    expect(compare('eq', 'a', ['a'])).toBe(false);
    expect(compare('lt', 1, [2])).toBe(false);
  });

  it('isLimitRef distingue o teto de valor literal, lista e nulo', () => {
    expect(isLimitRef({ limit: 'ads.daily_spend_cap_cents' })).toBe(true);
    expect(isLimitRef(null)).toBe(false);
    expect(isLimitRef(['a'])).toBe(false);
    expect(isLimitRef(3)).toBe(false);
  });
});
