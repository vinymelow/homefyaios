/** Os avisos de CPU e disco da tela Saúde (M11; ADR-051 ponto 3): acima do limite por mais tempo que o prazo, com a série cobrindo o prazo. */
import { describe, expect, it } from 'vitest';
import { sustainedWarnings } from '../../src/system/status';

const now = new Date('2026-10-29T12:00:00Z');
const thresholds = { cpuPct: 80, diskPct: 80, minutes: 60 };
const series = (minutes: number, cpu: number, disk = 50) =>
  Array.from({ length: minutes + 1 }, (_, i) => ({
    at: new Date(now.getTime() - i * 60_000),
    cpuPct: cpu,
    diskPct: disk,
  }));

describe('avisos sustentados', () => {
  it('CPU acima de 80% por mais de 1 h avisa, com a média e os minutos', () => {
    expect(sustainedWarnings(series(70, 92), thresholds, now)).toEqual([
      { kind: 'cpu', pct: 92, minutes: 70 },
    ]);
  });

  it('acima do limite há menos de 1 h não avisa (pico não é tendência)', () => {
    expect(sustainedWarnings(series(30, 99), thresholds, now)).toEqual([]);
  });

  it('um ponto abaixo do limite no meio zera a contagem', () => {
    const s = series(90, 95);
    s[20] = { ...(s[20] as (typeof s)[number]), cpuPct: 40 };
    expect(sustainedWarnings(s, thresholds, now)).toEqual([]);
  });

  it('disco e CPU avisam separados; exatamente no limite não avisa', () => {
    expect(sustainedWarnings(series(61, 80, 85), thresholds, now)).toEqual([
      { kind: 'disk', pct: 85, minutes: 61 },
    ]);
  });

  it('sem leituras, sem aviso', () => {
    expect(sustainedWarnings([], thresholds, now)).toEqual([]);
  });
});
