/**
 * Contrato dos tetos do dono (`PUT /api/limits/:key`, IMPLEMENTATION.md §11.2; G-94). A lista de chaves é FECHADA: uma chave que
 * o Alfred ainda não sabe usar é recusada (INV-011). Cada chave declara a faixa e se aceita só inteiros.
 */
import { describe, expect, it } from 'vitest';
import { EVENT_EXAMPLES } from '../src/events/examples';
import {
  EVENTS,
  isLimitKey,
  LIMIT_DEFINITIONS,
  LIMIT_KEYS,
  LimitsResponse,
  LimitSetRequest,
  LimitSetResponse,
} from '../src';

describe('LIMIT_DEFINITIONS', () => {
  it('cada chave tem o formato que o banco aceita (CHECK de `limits.key`) e uma faixa coerente', () => {
    expect(LIMIT_KEYS.length).toBeGreaterThan(0);
    for (const key of LIMIT_KEYS) {
      expect(key, key).toMatch(/^[a-z][a-z0-9_.]*$/);
      const def = LIMIT_DEFINITIONS[key];
      expect(def.min, key).toBeGreaterThanOrEqual(0);
      expect(def.max, key).toBeGreaterThan(def.min);
      expect(def.label.length, key).toBeGreaterThan(0);
      expect(def.unit.length, key).toBeGreaterThan(0);
    }
  });

  it('os tetos e os limiares dos anúncios existem (M6), todos inteiros e nenhum com valor embutido', () => {
    const ads = LIMIT_KEYS.filter((key) => key.startsWith('ads.'));
    expect(ads).toEqual(
      expect.arrayContaining([
        'ads.daily_spend_cap_cents',
        'ads.max_test_budget_per_concept_cents',
        'ads.min_daily_budget_per_adset_cents',
        'ads.rule.kill_no_purchase_bps',
        'ads.rule.scale_step_bps',
        'ads.rule.tracking_divergence_max_bps',
        'ads.fx.eur_usd_milli',
      ]),
    );
    for (const key of ads) {
      expect(LIMIT_DEFINITIONS[key].integer, key).toBe(true);
      // Nada de valor padrão na definição: o dono não fixou número de corte nem de escala (D-18, INV-011).
      expect(Object.keys(LIMIT_DEFINITIONS[key]).sort(), key).toEqual([
        'integer',
        'label',
        'max',
        'min',
        'unit',
      ]);
    }
  });

  it('o teto de minutos de voz existe, em minutos inteiros por dia', () => {
    expect(LIMIT_DEFINITIONS['voice.daily_minutes_cap']).toMatchObject({
      integer: true,
      min: 0,
      unit: 'minutos por dia',
    });
  });

  it('isLimitKey só reconhece as chaves da lista (nada herdado do protótipo de Object)', () => {
    expect(isLimitKey('voice.daily_minutes_cap')).toBe(true);
    for (const bad of ['ads.unknown_cap', 'toString', '__proto__', 'constructor', '']) {
      expect(isLimitKey(bad), bad).toBe(false);
    }
  });
});

describe('LimitSetRequest / LimitSetResponse', () => {
  it('o pedido é estrito: valor numérico, motivo opcional e sem campo a mais', () => {
    expect(LimitSetRequest.parse({ value: 30 })).toEqual({ value: 30 });
    expect(LimitSetRequest.parse({ value: 0, reason: '  teto inicial ' })).toEqual({
      value: 0,
      reason: 'teto inicial',
    });
    for (const bad of [
      {},
      { value: '30' },
      { value: null },
      { value: 1, extra: 1 },
      { value: 1, reason: ' ' },
    ]) {
      expect(LimitSetRequest.safeParse(bad).success, JSON.stringify(bad)).toBe(false);
    }
  });

  it('a resposta diz o valor de antes (nulo na primeira vez) e se algo mudou', () => {
    const ok = {
      key: 'voice.daily_minutes_cap',
      value: 30,
      previous: null,
      changed: true,
      updatedAt: '2026-10-16T12:00:00.000Z',
    };
    expect(LimitSetResponse.parse(ok)).toEqual(ok);
    expect(LimitSetResponse.safeParse({ ...ok, previous: 'x' }).success).toBe(false);
    expect(LimitSetResponse.safeParse({ ...ok, extra: 1 }).success).toBe(false);
  });
});

describe('o evento limit.changed', () => {
  it('aceita a primeira definição (de nulo) e a mudança, e recusa o que foge do contrato', () => {
    const schema = EVENTS['limit.changed'].payload;
    expect(schema.safeParse(EVENT_EXAMPLES['limit.changed']).success).toBe(true);
    expect(
      schema.safeParse({ limitKey: 'voice.daily_minutes_cap', from: 20, to: 30, reason: 'subi' })
        .success,
    ).toBe(true);
    expect(schema.safeParse({ limitKey: 'Voice', from: null, to: 1, reason: null }).success).toBe(
      false,
    );
    expect(schema.safeParse({ limitKey: 'a.b', from: null, to: 1 }).success).toBe(false);
  });

  it('só o dono emite, e sobre um assunto `limit`', () => {
    expect(EVENTS['limit.changed'].actors).toEqual(['operator']);
    expect(EVENTS['limit.changed'].subjects).toEqual(['limit']);
  });
});

describe('LimitsResponse (GET /api/limits)', () => {
  const item = {
    key: 'ai.video_max_cents',
    label: 'Teto por vídeo',
    unit: 'centavos de dólar por vídeo',
    min: 0,
    max: 10_000,
    integer: true,
    value: null,
    updatedAt: null,
    reference: 600,
  };

  it('um teto nunca definido tem valor nulo; a referência do pacote é outro campo e nunca o valor', () => {
    const parsed = LimitsResponse.parse({ items: [item] });
    expect(parsed.items[0]).toMatchObject({ value: null, reference: 600 });
    expect(
      LimitsResponse.parse({
        items: [{ ...item, value: 0, updatedAt: '2026-10-17T10:00:00.000Z' }],
      }).items[0]?.value,
    ).toBe(0);
  });

  it('é estrito: campo a mais, valor em texto ou instante fora do formato são recusados', () => {
    for (const bad of [
      { ...item, extra: 1 },
      { ...item, value: '600' },
      { ...item, updatedAt: 'ontem' },
      { ...item, reference: undefined },
    ]) {
      expect(LimitsResponse.safeParse({ items: [bad] }).success).toBe(false);
    }
  });
});
