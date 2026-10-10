/**
 * Tempo (INV-010, ADR-030). No banco e na API, instantes são UTC. O fuso só existe na borda:
 *  - `TZ_STORE` (padrão America/Denver) define o "dia" de vendas e de métricas;
 *  - `TZ_OPERATOR` (padrão Europe/Lisbon) define os horários humanos (briefing, horário silencioso).
 *
 * Tudo aqui usa `Intl` (sem biblioteca de datas) e trata horário de verão: dias de 23 e 25 horas, horário
 * local que não existe (salto da primavera) e horário local que acontece duas vezes (volta do outono).
 */
import { ValidationError } from './errors';

export const DEFAULT_STORE_TZ = 'America/Denver';
export const DEFAULT_OPERATOR_TZ = 'Europe/Lisbon';

export interface ZonedParts {
  year: number;
  month: number;
  day: number;
  hour: number;
  minute: number;
  second: number;
}

const formatters = new Map<string, Intl.DateTimeFormat>();

function formatter(tz: string): Intl.DateTimeFormat {
  const cached = formatters.get(tz);
  if (cached) return cached;
  let created: Intl.DateTimeFormat;
  try {
    created = new Intl.DateTimeFormat('en-US', {
      timeZone: tz,
      hourCycle: 'h23',
      year: 'numeric',
      month: 'numeric',
      day: 'numeric',
      hour: 'numeric',
      minute: 'numeric',
      second: 'numeric',
    });
  } catch (cause) {
    throw new ValidationError('time.invalid_zone', `fuso horário inválido: "${tz}"`, { cause });
  }
  formatters.set(tz, created);
  return created;
}

/** Valida e devolve o nome IANA do fuso. */
export function assertTimeZone(tz: string): string {
  formatter(tz);
  return tz;
}

/** Lê `TZ_STORE` e `TZ_OPERATOR` de um objeto de ambiente (não toca em `process.env`). */
export function resolveZones(env: Record<string, string | undefined>): {
  store: string;
  operator: string;
} {
  return {
    store: assertTimeZone(env.TZ_STORE || DEFAULT_STORE_TZ),
    operator: assertTimeZone(env.TZ_OPERATOR || DEFAULT_OPERATOR_TZ),
  };
}

/** Relógio de parede de `instant` em `tz`. */
export function zonedParts(instant: Date, tz: string): ZonedParts {
  const out = {} as Record<keyof ZonedParts, number>;
  for (const part of formatter(tz).formatToParts(instant)) {
    if (part.type !== 'literal') out[part.type as keyof ZonedParts] = Number(part.value);
  }
  return out;
}

/** Diferença (em ms) entre o relógio de parede de `tz` e o UTC, no instante dado. Leste é positivo. */
function offsetMs(instant: Date, tz: string): number {
  const p = zonedParts(instant, tz);
  const wallAsUtc = Date.UTC(p.year, p.month - 1, p.day, p.hour, p.minute, p.second);
  return wallAsUtc - Math.floor(instant.getTime() / 1000) * 1000;
}

/** Deslocamento do fuso em minutos no instante dado (Denver no verão: −360; Lisboa no verão: +60). */
export function tzOffsetMinutes(instant: Date, tz: string): number {
  return offsetMs(instant, tz) / 60_000;
}

const pad = (n: number, size = 2): string => String(n).padStart(size, '0');

/** Dia civil de `instant` em `tz`, como `YYYY-MM-DD`. */
export function localDate(instant: Date, tz: string): string {
  const p = zonedParts(instant, tz);
  return `${pad(p.year, 4)}-${pad(p.month)}-${pad(p.day)}`;
}

export interface LocalDate {
  year: number;
  month: number;
  day: number;
}

/** Lê `YYYY-MM-DD` e rejeita datas que não existem (2026-02-30). */
export function parseLocalDate(day: string): LocalDate {
  const invalid = (): ValidationError =>
    new ValidationError('time.invalid_date', `data inválida: "${day}" (esperado YYYY-MM-DD)`);
  const m = /^(\d{4})-(\d{2})-(\d{2})$/.exec(day);
  if (!m) throw invalid();
  const [year, month, d] = [Number(m[1]), Number(m[2]), Number(m[3])] as [number, number, number];
  // Ida e volta: 2026-02-30 vira 2026-03-02 e 0050-01-01 vira 1950-01-01 (Date.UTC trata 0–99 como 19xx).
  if (new Date(Date.UTC(year, month - 1, d)).toISOString().slice(0, 10) !== day) throw invalid();
  return { year, month, day: d };
}

/** Soma dias de calendário (sem fuso: 2026-03-07 + 1 = 2026-03-08, mesmo num dia de 23 horas). */
export function addDays(day: string, n: number): string {
  const { year, month, day: d } = parseLocalDate(day);
  const moved = new Date(Date.UTC(year, month - 1, d + n));
  return `${pad(moved.getUTCFullYear(), 4)}-${pad(moved.getUTCMonth() + 1)}-${pad(moved.getUTCDate())}`;
}

export interface LocalToUtcOptions {
  /** Horário que acontece duas vezes (volta do horário de verão). Padrão: a primeira ocorrência. */
  overlap?: 'earlier' | 'later';
}

const DAY_MS = 86_400_000;

/**
 * Converte um relógio de parede em `tz` para o instante UTC.
 *  - horário que não existe (salto da primavera): avança para o primeiro instante válido (02:30 → 03:30);
 *  - horário ambíguo (volta do outono): escolhe `overlap` (padrão: a primeira ocorrência).
 */
export function localToUtc(
  wall: ZonedParts | (Omit<ZonedParts, 'second'> & { second?: number }),
  tz: string,
  options: LocalToUtcOptions = {},
): Date {
  const asUtc = Date.UTC(
    wall.year,
    wall.month - 1,
    wall.day,
    wall.hour,
    wall.minute,
    wall.second ?? 0,
  );
  // Deslocamentos de um dia antes e um dia depois: bastam para enxergar qualquer transição.
  const before = offsetMs(new Date(asUtc - DAY_MS), tz);
  const after = offsetMs(new Date(asUtc + DAY_MS), tz);
  const first = asUtc - before;
  const second = asUtc - after;
  const firstValid = offsetMs(new Date(first), tz) === before;
  const secondValid = offsetMs(new Date(second), tz) === after;

  if (firstValid && secondValid) {
    // Sem transição por perto os dois coincidem; numa sobreposição são dois instantes distintos.
    return new Date(
      options.overlap === 'later' ? Math.max(first, second) : Math.min(first, second),
    );
  }
  if (secondValid) return new Date(second);
  return new Date(first); // válido, ou horário inexistente: avança usando o deslocamento anterior
}

/** Início (inclusivo) e fim (exclusivo) de um dia civil em `tz`. Um dia pode ter 23, 24 ou 25 horas. */
export function dayBoundsUtc(day: string, tz: string): { start: Date; end: Date } {
  const d = parseLocalDate(day);
  const next = parseLocalDate(addDays(day, 1));
  return {
    start: localToUtc({ ...d, hour: 0, minute: 0 }, tz),
    end: localToUtc({ ...next, hour: 0, minute: 0 }, tz),
  };
}

/** Lê `HH:MM` (24 h) e devolve minutos desde a meia-noite. */
export function parseHm(hm: string): number {
  const m = /^([01]\d|2[0-3]):([0-5]\d)$/.exec(hm);
  if (!m) throw new ValidationError('time.invalid_time', `hora inválida: "${hm}" (esperado HH:MM)`);
  return Number(m[1]) * 60 + Number(m[2]);
}

export interface QuietHours {
  from: string;
  to: string;
}

/**
 * `true` se `instant` cai no horário silencioso (relógio de `tz`). A janela pode cruzar a meia-noite
 * (23:00–08:00); o fim é exclusivo. `from === to` é uma janela vazia.
 */
export function isQuietHours(instant: Date, quiet: QuietHours, tz: string): boolean {
  const from = parseHm(quiet.from);
  const to = parseHm(quiet.to);
  const p = zonedParts(instant, tz);
  const now = p.hour * 60 + p.minute;
  if (from === to) return false;
  return from < to ? now >= from && now < to : now >= from || now < to;
}

/** Próxima ocorrência, estritamente depois de `after`, do horário `HH:MM` no relógio de `tz`. */
export function nextLocalTime(hm: string, tz: string, after: Date): Date {
  const minutes = parseHm(hm);
  const hour = Math.floor(minutes / 60);
  const minute = minutes % 60;
  const today = localDate(after, tz);
  const candidate = localToUtc({ ...parseLocalDate(today), hour, minute }, tz);
  if (candidate.getTime() > after.getTime()) return candidate;
  return localToUtc({ ...parseLocalDate(addDays(today, 1)), hour, minute }, tz);
}

/**
 * Ocorrência mais recente, no instante `upTo` ou antes (inclusive), do horário `HH:MM` no relógio de `tz`. É a outra
 * metade de `nextLocalTime`: o agendador diário usa esta para saber qual execução já venceu, mesmo que o processo tenha
 * ficado fora do ar na hora marcada.
 */
export function latestLocalTime(hm: string, tz: string, upTo: Date): Date {
  const minutes = parseHm(hm);
  const hour = Math.floor(minutes / 60);
  const minute = minutes % 60;
  const today = localDate(upTo, tz);
  const candidate = localToUtc({ ...parseLocalDate(today), hour, minute }, tz);
  if (candidate.getTime() <= upTo.getTime()) return candidate;
  return localToUtc({ ...parseLocalDate(addDays(today, -1)), hour, minute }, tz);
}
