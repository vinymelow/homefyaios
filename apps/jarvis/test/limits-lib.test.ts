/**
 * Os tetos em dólares (M5; INV-010): o dono digita "6" ou "6,50" e a conta até centavos (ou micro-dólares) é só de inteiros, sem
 * ponto flutuante. Texto, sinal, separador de milhar e casas a mais viram `null` antes de ir ao servidor.
 */
import type { LimitView } from '@homefy/contracts';
import { describe, expect, it } from 'vitest';
import { formatCap, missingVideoCaps, parseDollars, VIDEO_CAPS } from '@/lib/limits';
import { limits } from './components/support';

describe('parseDollars (centavos)', () => {
  it.each([
    ['6', 600],
    ['6,5', 650],
    ['6,50', 650],
    ['6.50', 650],
    ['0,05', 5],
    ['0', 0],
    ['  12 ', 1200],
    ['99999,99', 9_999_999],
  ])('%s → %s', (raw, expected) => {
    expect(parseDollars(raw, 100)).toBe(expected);
  });

  it.each([
    '',
    ' ',
    'abc',
    '-1',
    '+1',
    '1,2,3',
    '1.000,00',
    '6,555',
    '6,',
    ',5',
    '1e3',
    '0x10',
    '12345678',
  ])('recusa %j', (raw) => {
    expect(parseDollars(raw, 100)).toBeNull();
  });

  it('nenhum número passa por ponto flutuante: 0,07 vira 7 e 19,99 vira 1999', () => {
    expect(parseDollars('0,07', 100)).toBe(7);
    expect(parseDollars('19,99', 100)).toBe(1999);
    expect(parseDollars('1,15', 100)).toBe(115);
  });
});

describe('parseDollars (micro-dólares)', () => {
  it.each([
    ['12', 12_000_000],
    ['12,5', 12_500_000],
    ['0,000001', 1],
    ['0,05', 50_000],
    ['3,141592', 3_141_592],
  ])('%s → %s', (raw, expected) => {
    expect(parseDollars(raw, 1_000_000)).toBe(expected);
  });

  it('mais de seis casas não cabe', () => {
    expect(parseDollars('1,0000001', 1_000_000)).toBeNull();
  });
});

describe('formatCap', () => {
  const [video, daily, product] = VIDEO_CAPS;
  it('centavos em dólares com duas casas; micro-dólares com quatro', () => {
    expect(formatCap(video, 600)).toBe('US$ 6,00');
    expect(formatCap(daily, 4000)).toBe('US$ 40,00');
    expect(formatCap(product, 12_500_000)).toBe('US$ 12,5000');
  });
});

describe('missingVideoCaps', () => {
  it('os três faltam até o dono definir cada um (zero conta como definido: desliga)', () => {
    expect(missingVideoCaps(limits().items).map((cap) => cap.key)).toEqual([
      'ai.video_max_cents',
      'ai.daily_cap_cents',
      'ai.cost_per_product_cap_micros',
    ]);
    expect(
      missingVideoCaps(limits({ 'ai.video_max_cents': 600, 'ai.daily_cap_cents': 0 }).items).map(
        (cap) => cap.key,
      ),
    ).toEqual(['ai.cost_per_product_cap_micros']);
    expect(
      missingVideoCaps(
        limits({
          'ai.video_max_cents': 1,
          'ai.daily_cap_cents': 1,
          'ai.cost_per_product_cap_micros': 1,
        }).items,
      ),
    ).toEqual([]);
  });

  it('uma lista sem a chave também conta como não definido', () => {
    const none: LimitView[] = [];
    expect(missingVideoCaps(none)).toHaveLength(3);
  });
});
