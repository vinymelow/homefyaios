/**
 * `Result`: erro esperado como valor, não como exceção. Exceções ficam para bugs (`InvariantError`).
 * Quem recebe um `Err` é obrigado, pelo compilador, a tratá-lo antes de usar o valor.
 */
import { errorMessage } from './errors';

export interface Ok<T> {
  readonly ok: true;
  readonly value: T;
}

export interface Err<E> {
  readonly ok: false;
  readonly error: E;
}

export type Result<T, E = Error> = Ok<T> | Err<E>;

export const ok = <T>(value: T): Ok<T> => ({ ok: true, value });
export const err = <E>(error: E): Err<E> => ({ ok: false, error });

export const map = <T, U, E>(r: Result<T, E>, fn: (value: T) => U): Result<U, E> =>
  r.ok ? ok(fn(r.value)) : r;

export const mapErr = <T, E, F>(r: Result<T, E>, fn: (error: E) => F): Result<T, F> =>
  r.ok ? r : err(fn(r.error));

export const andThen = <T, U, E>(r: Result<T, E>, fn: (value: T) => Result<U, E>): Result<U, E> =>
  r.ok ? fn(r.value) : r;

export const unwrapOr = <T, E>(r: Result<T, E>, fallback: T): T => (r.ok ? r.value : fallback);

/** Devolve o valor ou lança o erro (use em testes e em fronteiras, nunca para "ignorar" o erro). */
export function unwrap<T, E>(r: Result<T, E>): T {
  if (r.ok) return r.value;
  throw r.error instanceof Error ? r.error : new Error(errorMessage(r.error));
}

export const match = <T, E, R>(
  r: Result<T, E>,
  cases: { ok: (value: T) => R; err: (error: E) => R },
): R => (r.ok ? cases.ok(r.value) : cases.err(r.error));

/** Executa `fn` e converte uma exceção em `Err`. */
export function attempt<T>(fn: () => T): Result<T, unknown> {
  try {
    return ok(fn());
  } catch (e) {
    return err(e);
  }
}

/** Aguarda `promise` e converte uma rejeição em `Err`. */
export async function attemptAsync<T>(promise: Promise<T>): Promise<Result<T, unknown>> {
  try {
    return ok(await promise);
  } catch (e) {
    return err(e);
  }
}
