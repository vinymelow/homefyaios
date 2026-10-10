/**
 * Dinheiro (INV-010, ADR-030).
 *
 * No banco: `bigint`. Aqui: inteiros seguros (`Number.isSafeInteger`) com tipo de marca, para o
 * compilador impedir a mistura de centavos de USD, micro-dólares e pontos-base. Nunca `float`.
 * Contas com fração passam por `bigint` exato e exigem o modo de arredondamento.
 */
import { assertNever, ValidationError } from './errors';

declare const BRAND: unique symbol;
type Brand<B extends string> = { readonly [BRAND]: B };

/** Centavos de USD. */
export type Cents = number & Brand<'cents'>;
/** Micro-dólares (US$ 0,000001): o custo de uma chamada de modelo é fração de centavo. */
export type MicroUsd = number & Brand<'micro_usd'>;
/** Pontos-base: 10 000 = 100%. */
export type Bps = number & Brand<'bps'>;

/**
 * `floor` e `ceil` vão para −∞ e +∞. `half_up` é o arredondamento comercial: metade vai
 * para longe do zero (2,5 → 3 e −2,5 → −3).
 */
export type RoundMode = 'floor' | 'ceil' | 'half_up';

const MAX_SAFE = BigInt(Number.MAX_SAFE_INTEGER);
const MIN_SAFE = -MAX_SAFE;

function safeInt(n: number, what: string): number {
  if (!Number.isSafeInteger(n)) {
    throw new ValidationError(
      'money.not_safe_integer',
      `${what} precisa ser um inteiro seguro, recebi ${String(n)}`,
    );
  }
  return n;
}

function fromBig(n: bigint, what: string): number {
  if (n > MAX_SAFE || n < MIN_SAFE) {
    throw new ValidationError('money.overflow', `${what} estoura o intervalo de inteiros seguros`);
  }
  return Number(n);
}

export const cents = (n: number): Cents => safeInt(n, 'centavos') as Cents;
export const microUsd = (n: number): MicroUsd => safeInt(n, 'micro-dólares') as MicroUsd;
export const bps = (n: number): Bps => safeInt(n, 'pontos-base') as Bps;

export const ZERO: Cents = 0 as Cents;

export const addCents = (a: Cents, b: Cents): Cents => cents(a + b);
export const subCents = (a: Cents, b: Cents): Cents => cents(a - b);
export const mulCents = (a: Cents, k: number): Cents => cents(a * safeInt(k, 'multiplicador'));

/** Soma com verificação a cada passo: nunca devolve um valor impreciso. */
export function sumCents(values: readonly Cents[]): Cents {
  let total = 0;
  for (const v of values) total = safeInt(total + v, 'soma');
  return total as Cents;
}

/** Divisão inteira exata de `num / den` (`den` > 0) com arredondamento explícito. */
export function divRound(num: bigint, den: bigint, mode: RoundMode): bigint {
  if (den <= 0n) throw new ValidationError('money.bad_divisor', 'o divisor precisa ser positivo');
  const q = num / den; // trunca em direção ao zero
  const r = num % den; // tem o sinal de `num`
  if (r === 0n) return q;
  switch (mode) {
    case 'floor':
      return num < 0n ? q - 1n : q;
    case 'ceil':
      return num > 0n ? q + 1n : q;
    case 'half_up': {
      const twiceRemainder = (r < 0n ? -r : r) * 2n;
      if (twiceRemainder < den) return q;
      return num < 0n ? q - 1n : q + 1n;
    }
    default:
      return assertNever(mode, 'modo de arredondamento');
  }
}

/** `valor × taxa`, com a multiplicação feita em `bigint` (sem perda mesmo em valores grandes). */
export function applyBps(value: Cents, rate: Bps, mode: RoundMode): Cents {
  const exact = divRound(BigInt(value) * BigInt(rate), 10_000n, mode);
  return fromBig(exact, 'resultado') as Cents;
}

/**
 * 20 → 2000 pontos-base; aceita até duas casas (12,5 → 1250) e tolera o ruído de ponto flutuante
 * (0.1 + 0.2 → 30). Rejeita o que tem mais de duas casas (12,345): isso seria dinheiro perdido em silêncio.
 */
export function percentToBps(percent: number): Bps {
  const raw = percent * 100;
  const rounded = Math.round(raw);
  if (!Number.isFinite(raw) || Math.abs(raw - rounded) > 1e-6) {
    throw new ValidationError(
      'money.bad_percent',
      `percentual com mais de duas casas: ${String(percent)}`,
    );
  }
  return bps(rounded);
}

/** Razão entre dois valores (ex.: ROAS = receita ÷ gasto). É um número, não dinheiro. */
export function ratio(numerator: Cents, denominator: Cents): number {
  if (denominator === 0) {
    throw new ValidationError(
      'money.division_by_zero',
      'a razão exige denominador diferente de zero',
    );
  }
  return numerator / denominator;
}

const MICROS_PER_CENT = 10_000;

export function microUsdToCents(value: MicroUsd, mode: RoundMode): Cents {
  return fromBig(divRound(BigInt(value), BigInt(MICROS_PER_CENT), mode), 'resultado') as Cents;
}

export function centsToMicroUsd(value: Cents): MicroUsd {
  return fromBig(BigInt(value) * BigInt(MICROS_PER_CENT), 'resultado') as MicroUsd;
}

export type Locale = 'pt-BR' | 'en-US';

/** `US$ 1.234,56` (pt-BR, o padrão do Jarvis e dos cartões) ou `$1,234.56` (en-US). */
export function formatUsd(value: Cents, locale: Locale = 'pt-BR'): string {
  const abs = Math.abs(value);
  const whole = String(Math.floor(abs / 100));
  const fraction = String(abs % 100).padStart(2, '0');
  const sign = value < 0 ? '-' : '';
  if (locale === 'pt-BR') {
    return `${sign}US$ ${whole.replace(/\B(?=(\d{3})+(?!\d))/g, '.')},${fraction}`;
  }
  return `${sign}$${whole.replace(/\B(?=(\d{3})+(?!\d))/g, ',')}.${fraction}`;
}

/** `"12.34"` → 1234. Só ponto decimal e até duas casas; nada de vírgula, símbolo ou notação científica. */
export function parseUsd(input: string): Cents {
  const m = /^(-)?(\d+)(?:\.(\d{1,2}))?$/.exec(input.trim());
  if (!m) {
    throw new ValidationError('money.invalid_format', `valor em dólares inválido: "${input}"`);
  }
  // Os grupos 2 (inteiros) sempre existem quando a expressão casa; 1 (sinal) e 3 (centavos) são opcionais.
  const [, sign, whole, fraction] = m as unknown as [
    string,
    string | undefined,
    string,
    string | undefined,
  ];
  const total = BigInt(whole) * 100n + BigInt((fraction ?? '').padEnd(2, '0'));
  return fromBig(sign ? -total : total, 'valor') as Cents;
}
