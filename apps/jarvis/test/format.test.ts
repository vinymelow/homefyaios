import { describe, expect, it } from 'vitest';
import { formatCents, formatDateTime, formatMicroUsd, formatTime } from '../lib/format';

describe('dinheiro', () => {
  it('centavos viram dólar em pt-BR, sem ponto flutuante', () => {
    expect(formatCents(123_456)).toBe('US$ 1.234,56');
    expect(formatCents(5)).toBe('US$ 0,05');
    expect(formatCents(0)).toBe('US$ 0,00');
    expect(formatCents(-1500)).toBe('-US$ 15,00');
  });

  it('micro-dólares com 4 casas, só com inteiros', () => {
    expect(formatMicroUsd(84_500)).toBe('US$ 0,0845');
    expect(formatMicroUsd(1_000_000)).toBe('US$ 1,0000');
    expect(formatMicroUsd(1_234_567_890)).toBe('US$ 1.234,5678');
    expect(formatMicroUsd(0)).toBe('US$ 0,0000');
    expect(formatMicroUsd(7)).toBe('US$ 0,0000');
  });
});

describe('tempo no fuso do operador (Lisboa)', () => {
  it('inverno (WET, UTC+0) e verão (WEST, UTC+1)', () => {
    expect(formatTime('2026-01-15T12:30:05.000Z')).toBe('12:30:05');
    expect(formatTime('2026-07-15T12:30:05.000Z')).toBe('13:30:05');
  });

  it('data e hora curtas', () => {
    expect(formatDateTime('2026-10-10T12:00:00.000Z')).toMatch(/10\/10.*13:00/);
  });
});
