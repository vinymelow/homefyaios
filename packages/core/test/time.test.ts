import { describe, expect, it } from 'vitest';
import {
  addDays,
  assertTimeZone,
  dayBoundsUtc,
  isQuietHours,
  latestLocalTime,
  localDate,
  localToUtc,
  nextLocalTime,
  parseHm,
  parseLocalDate,
  resolveZones,
  tzOffsetMinutes,
  ValidationError,
  zonedParts,
} from '../src';

// Fatos de 2026 que os testes usam:
//  Denver: horário de verão começa 08/03 às 02:00 (09:00Z) e termina 01/11 às 02:00 (08:00Z).
//  Lisboa: começa 29/03 às 01:00Z e termina 25/10 às 01:00Z.
const D = 'America/Denver';
const L = 'Europe/Lisbon';
const at = (iso: string): Date => new Date(iso);
const iso = (d: Date): string => d.toISOString().replace('.000Z', 'Z');

const code = (fn: () => unknown): string => {
  try {
    fn();
  } catch (e) {
    return e instanceof ValidationError ? e.code : `outro erro: ${String(e)}`;
  }
  return 'não lançou';
};

describe('INV-010 — relógio de parede e deslocamento', () => {
  it('Denver em outubro está em MDT (−6 h); depois de 1/11, em MST (−7 h)', () => {
    expect(zonedParts(at('2026-10-10T08:30:00Z'), D)).toEqual({
      year: 2026,
      month: 10,
      day: 10,
      hour: 2,
      minute: 30,
      second: 0,
    });
    expect(tzOffsetMinutes(at('2026-10-10T08:30:00Z'), D)).toBe(-360);
    expect(tzOffsetMinutes(at('2026-11-02T12:00:00Z'), D)).toBe(-420);
  });

  it('Lisboa: +60 no verão, 0 no inverno', () => {
    expect(zonedParts(at('2026-10-10T08:30:00Z'), L).hour).toBe(9);
    expect(tzOffsetMinutes(at('2026-10-10T08:30:00Z'), L)).toBe(60);
    expect(tzOffsetMinutes(at('2026-11-01T12:00:00Z'), L)).toBe(0);
  });

  it('meia-noite local é hora 0, nunca 24', () => {
    expect(zonedParts(at('2026-10-10T06:00:00Z'), D).hour).toBe(0);
  });

  it('o "dia" da loja vira à meia-noite de Denver, não à de UTC nem à de Lisboa', () => {
    expect(localDate(at('2026-10-10T05:59:59Z'), D)).toBe('2026-10-09');
    expect(localDate(at('2026-10-10T06:00:00Z'), D)).toBe('2026-10-10');
    expect(localDate(at('2026-10-10T22:59:59Z'), L)).toBe('2026-10-10');
    expect(localDate(at('2026-10-10T23:00:00Z'), L)).toBe('2026-10-11');
  });

  it('um mesmo instante cai em dias diferentes na loja e no operador', () => {
    const instant = at('2026-10-10T03:00:00Z'); // 21:00 de 9/10 em Denver, 04:00 de 10/10 em Lisboa
    expect(localDate(instant, D)).toBe('2026-10-09');
    expect(localDate(instant, L)).toBe('2026-10-10');
  });

  it('reaproveita o formatador e rejeita fuso inexistente', () => {
    expect(assertTimeZone(D)).toBe(D);
    expect(assertTimeZone(D)).toBe(D);
    expect(code(() => assertTimeZone('Mars/Olympus_Mons'))).toBe('time.invalid_zone');
  });
});

describe('INV-010 — fusos configurados por ambiente', () => {
  it('usa os padrões da loja e do operador', () => {
    expect(resolveZones({})).toEqual({ store: D, operator: L });
    expect(resolveZones({ TZ_STORE: '', TZ_OPERATOR: '' })).toEqual({ store: D, operator: L });
  });

  it('aceita sobrescrever e valida', () => {
    expect(resolveZones({ TZ_STORE: 'America/New_York', TZ_OPERATOR: 'UTC' })).toEqual({
      store: 'America/New_York',
      operator: 'UTC',
    });
    expect(code(() => resolveZones({ TZ_STORE: 'Nope/Nope' }))).toBe('time.invalid_zone');
    expect(code(() => resolveZones({ TZ_OPERATOR: 'Nope/Nope' }))).toBe('time.invalid_zone');
  });
});

describe('INV-010 — datas de calendário', () => {
  it('soma dias atravessando mês, ano e bissexto', () => {
    expect(addDays('2026-02-28', 1)).toBe('2026-03-01');
    expect(addDays('2028-02-28', 1)).toBe('2028-02-29');
    expect(addDays('2026-12-31', 1)).toBe('2027-01-01');
    expect(addDays('2026-03-01', -1)).toBe('2026-02-28');
    expect(addDays('2026-03-07', 1)).toBe('2026-03-08'); // dia de 23 horas, mas ainda +1 dia
    expect(addDays('2026-10-10', 0)).toBe('2026-10-10');
  });

  it('lê datas válidas', () => {
    expect(parseLocalDate('2026-10-10')).toEqual({ year: 2026, month: 10, day: 10 });
    expect(parseLocalDate('2028-02-29')).toEqual({ year: 2028, month: 2, day: 29 });
  });

  it.each([
    '2026-02-30',
    '2026-13-01',
    '2026-00-10',
    '2026-04-31',
    '0050-01-01',
    '2026-1-1',
    'ontem',
    '',
  ])('rejeita "%s"', (value) => {
    expect(code(() => parseLocalDate(value))).toBe('time.invalid_date');
  });
});

describe('INV-010 — dias de 23, 24 e 25 horas', () => {
  const hours = (s: { start: Date; end: Date }): number =>
    (s.end.getTime() - s.start.getTime()) / 3_600_000;

  it('um dia comum em Denver tem 24 horas', () => {
    const b = dayBoundsUtc('2026-10-10', D);
    expect(iso(b.start)).toBe('2026-10-10T06:00:00Z');
    expect(iso(b.end)).toBe('2026-10-11T06:00:00Z');
    expect(hours(b)).toBe(24);
  });

  it('8/3 (salto da primavera) tem 23 horas', () => {
    const b = dayBoundsUtc('2026-03-08', D);
    expect(iso(b.start)).toBe('2026-03-08T07:00:00Z');
    expect(iso(b.end)).toBe('2026-03-09T06:00:00Z');
    expect(hours(b)).toBe(23);
  });

  it('1/11 (volta do outono) tem 25 horas', () => {
    const b = dayBoundsUtc('2026-11-01', D);
    expect(iso(b.start)).toBe('2026-11-01T06:00:00Z');
    expect(iso(b.end)).toBe('2026-11-02T07:00:00Z');
    expect(hours(b)).toBe(25);
  });

  it('25/10 em Lisboa tem 25 horas', () => {
    const b = dayBoundsUtc('2026-10-25', L);
    expect(iso(b.start)).toBe('2026-10-24T23:00:00Z');
    expect(iso(b.end)).toBe('2026-10-26T00:00:00Z');
    expect(hours(b)).toBe(25);
  });

  it('os dias de uma semana se encaixam sem buraco nem sobreposição', () => {
    let previousEnd: Date | undefined;
    for (let i = 0; i < 14; i += 1) {
      const b = dayBoundsUtc(addDays('2026-10-28', i), D); // atravessa a volta do horário de verão
      if (previousEnd) expect(b.start.getTime()).toBe(previousEnd.getTime());
      previousEnd = b.end;
    }
  });
});

describe('INV-010 — relógio local → UTC', () => {
  it('um horário comum', () => {
    expect(iso(localToUtc({ year: 2026, month: 10, day: 10, hour: 9, minute: 15 }, D))).toBe(
      '2026-10-10T15:15:00Z',
    );
    expect(
      iso(localToUtc({ year: 2026, month: 10, day: 10, hour: 9, minute: 15, second: 30 }, D)),
    ).toBe('2026-10-10T15:15:30Z');
  });

  it('horário que não existe (salto da primavera) avança para o primeiro instante válido', () => {
    // 8/3 em Denver: 02:00 pula para 03:00, então 02:30 vira 03:30 MDT
    expect(iso(localToUtc({ year: 2026, month: 3, day: 8, hour: 2, minute: 30 }, D))).toBe(
      '2026-03-08T09:30:00Z',
    );
    // 29/3 em Lisboa: 01:00 pula para 02:00, então 01:30 vira 02:30 WEST
    expect(iso(localToUtc({ year: 2026, month: 3, day: 29, hour: 1, minute: 30 }, L))).toBe(
      '2026-03-29T01:30:00Z',
    );
  });

  it('horário ambíguo (volta do outono): a primeira ocorrência por padrão, a segunda se pedido', () => {
    const wall = { year: 2026, month: 11, day: 1, hour: 1, minute: 30 };
    expect(iso(localToUtc(wall, D))).toBe('2026-11-01T07:30:00Z'); // 01:30 MDT
    expect(iso(localToUtc(wall, D, { overlap: 'earlier' }))).toBe('2026-11-01T07:30:00Z');
    expect(iso(localToUtc(wall, D, { overlap: 'later' }))).toBe('2026-11-01T08:30:00Z'); // 01:30 MST

    const lisbon = { year: 2026, month: 10, day: 25, hour: 1, minute: 30 };
    expect(iso(localToUtc(lisbon, L))).toBe('2026-10-25T00:30:00Z');
    expect(iso(localToUtc(lisbon, L, { overlap: 'later' }))).toBe('2026-10-25T01:30:00Z');
  });

  it('propriedade: converter o relógio de parede de volta recupera o instante (ou o seu gêmeo ambíguo)', () => {
    const start = Date.parse('2026-01-01T00:00:00Z');
    const end = Date.parse('2026-12-31T23:59:59Z');
    for (const tz of [D, L]) {
      for (let t = start + 15 * 60_000; t < end; t += 30 * 60_000) {
        const instant = new Date(t);
        const wall = zonedParts(instant, tz);
        const earlier = localToUtc(wall, tz).getTime();
        const later = localToUtc(wall, tz, { overlap: 'later' }).getTime();
        expect([earlier, later], `${tz} ${instant.toISOString()}`).toContain(t);
      }
    }
    // Varredura de um ano inteiro, de meia em meia hora, nos dois fusos (~35 mil conversões com Intl): sob CPU
    // disputada pelos outros pacotes (turbo roda tudo em paralelo) passa dos 5 s padrão sem estar errada.
  }, 60_000);
});

describe('INV-010 — horas HH:MM e horário silencioso', () => {
  it('lê horas válidas', () => {
    expect(parseHm('00:00')).toBe(0);
    expect(parseHm('08:30')).toBe(510);
    expect(parseHm('23:59')).toBe(1439);
  });

  it.each(['24:00', '8:30', '08:60', 'abc', '', '12:5'])('rejeita "%s"', (value) => {
    expect(code(() => parseHm(value))).toBe('time.invalid_time');
  });

  const quiet = { from: '23:00', to: '08:00' }; // padrão de knowledge/ops/limits.yaml (Lisboa)

  it.each([
    ['2026-10-10T22:00:00Z', true], // 23:00 WEST: início inclusivo
    ['2026-10-10T22:59:00Z', true],
    ['2026-10-10T23:30:00Z', true], // 00:30 WEST: depois da meia-noite
    ['2026-10-11T06:59:00Z', true], // 07:59 WEST
    ['2026-10-11T07:00:00Z', false], // 08:00 WEST: fim exclusivo
    ['2026-10-10T12:00:00Z', false], // 13:00 WEST
    ['2026-10-10T21:59:00Z', false], // 22:59 WEST: ainda antes da janela
  ])('Lisboa 23:00–08:00 em %s → %s', (instant, expected) => {
    expect(isQuietHours(at(instant), quiet, L)).toBe(expected);
  });

  it('janela que não cruza a meia-noite', () => {
    const lunch = { from: '13:00', to: '14:00' };
    expect(isQuietHours(at('2026-10-10T12:30:00Z'), lunch, L)).toBe(true); // 13:30 WEST
    expect(isQuietHours(at('2026-10-10T13:00:00Z'), lunch, L)).toBe(false); // 14:00 WEST
    expect(isQuietHours(at('2026-10-10T11:59:00Z'), lunch, L)).toBe(false); // 12:59 WEST
  });

  it('janela vazia (from = to) nunca é silenciosa', () => {
    expect(isQuietHours(at('2026-10-10T12:00:00Z'), { from: '10:00', to: '10:00' }, L)).toBe(false);
  });

  it('segue o relógio do fuso, não o UTC', () => {
    // 05:00Z é 23:00 em Denver (silencioso) e 06:00 em Lisboa (silencioso); 07:30Z é 01:30 em Denver
    expect(isQuietHours(at('2026-10-10T05:00:00Z'), quiet, D)).toBe(true);
    expect(isQuietHours(at('2026-10-10T18:00:00Z'), quiet, D)).toBe(false); // 12:00 em Denver
  });
});

describe('INV-010 — próximo horário agendado (briefing às 08:30 de Lisboa)', () => {
  it('antes do horário: é hoje', () => {
    expect(iso(nextLocalTime('08:30', L, at('2026-10-10T07:29:59Z')))).toBe('2026-10-10T07:30:00Z');
  });

  it('no instante exato ou depois: é amanhã (estritamente depois)', () => {
    expect(iso(nextLocalTime('08:30', L, at('2026-10-10T07:30:00Z')))).toBe('2026-10-11T07:30:00Z');
    expect(iso(nextLocalTime('08:30', L, at('2026-10-10T08:00:00Z')))).toBe('2026-10-11T07:30:00Z');
  });

  it('atravessa a volta do horário de verão: 08:30 deixa de ser 07:30Z e passa a 08:30Z', () => {
    expect(iso(nextLocalTime('08:30', L, at('2026-10-24T08:00:00Z')))).toBe('2026-10-25T08:30:00Z');
  });

  it('um horário que cai no salto da primavera avança para depois dele', () => {
    expect(iso(nextLocalTime('02:30', D, at('2026-03-08T00:00:00Z')))).toBe('2026-03-08T09:30:00Z');
  });
});

describe('INV-010 — ocorrência mais recente de um horário (reconciliação das 03:00 de Denver)', () => {
  it('antes do horário de hoje: a mais recente é a de ontem', () => {
    // 03:00 em Denver (MDT, −6 h) é 09:00Z.
    expect(iso(latestLocalTime('03:00', D, at('2026-10-10T08:59:59Z')))).toBe(
      '2026-10-09T09:00:00Z',
    );
  });

  it('no instante exato (inclusive) ou depois: é a de hoje', () => {
    expect(iso(latestLocalTime('03:00', D, at('2026-10-10T09:00:00Z')))).toBe(
      '2026-10-10T09:00:00Z',
    );
    expect(iso(latestLocalTime('03:00', D, at('2026-10-10T20:00:00Z')))).toBe(
      '2026-10-10T09:00:00Z',
    );
  });

  it('atravessa a volta do horário de verão: 03:00 passa de 09:00Z a 10:00Z', () => {
    // Em 01/11 Denver volta para MST (−7 h): às 09:30Z são 02:30 locais, ainda antes das 03:00.
    expect(iso(latestLocalTime('03:00', D, at('2026-11-01T09:30:00Z')))).toBe(
      '2026-10-31T09:00:00Z',
    );
    expect(iso(latestLocalTime('03:00', D, at('2026-11-01T10:00:00Z')))).toBe(
      '2026-11-01T10:00:00Z',
    );
  });

  it('um horário que cai no salto da primavera vale depois dele', () => {
    expect(iso(latestLocalTime('02:30', D, at('2026-03-08T12:00:00Z')))).toBe(
      '2026-03-08T09:30:00Z',
    );
  });

  it('hora inválida é recusada', () => {
    expect(code(() => latestLocalTime('3am', D, at('2026-10-10T12:00:00Z')))).toBe(
      'time.invalid_time',
    );
  });
});
