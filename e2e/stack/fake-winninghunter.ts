/**
 * O WinningHunter FALSO (ADR-044 §4) visto pelo teste: o catálogo que as buscas devolvem, o crédito que sobrou e as buscas que CHEGARAM
 * (a verdade independente do que o Alfred diz ter feito). Fala direto com ele, sem passar pela Alfred.
 */
import { FAKE_WINNINGHUNTER_URL } from './env';

/** Uma linha de rede, como o WinningHunter a devolveria (objeto cru; o cliente do Alfred a sanea, INV-004). */
export type FakeWinningHunterRow = Record<string, unknown> & { kind: string; terms: string };

export interface FakeWinningHunterState {
  credits: number;
  queries: { kind: string; terms: string; limit: number }[];
}

async function call<T>(method: 'GET' | 'POST', path: string, body?: unknown): Promise<T> {
  const response = await fetch(`${FAKE_WINNINGHUNTER_URL}${path}`, {
    method,
    ...(body === undefined
      ? {}
      : { headers: { 'content-type': 'application/json' }, body: JSON.stringify(body) }),
  });
  if (!response.ok)
    throw new Error(`o WinningHunter falso respondeu ${response.status} em ${path}`);
  return (await response.json()) as T;
}

export const winningHunterState = (): Promise<FakeWinningHunterState> =>
  call('GET', '/__fake/state');

/** Troca o catálogo que as buscas devolvem. */
export const setWinningHunterRows = (rows: readonly FakeWinningHunterRow[]): Promise<unknown> =>
  call('POST', '/__fake/rows', { rows });

/** Define o crédito que sobrou no plano. */
export const setWinningHunterCredits = (credits: number): Promise<unknown> =>
  call('POST', '/__fake/credits', { credits });

/** As próximas `times` chamadas falham (`http`, `network` ou `bad_body`). */
export const injectWinningHunterFault = (
  kind: 'http' | 'network' | 'bad_body',
  times = 1,
  status?: number,
): Promise<unknown> =>
  call('POST', '/__fake/faults', { kind, times, ...(status ? { status } : {}) });

/** Repõe o crédito, esquece as faltas e o registro das buscas (o catálogo continua). */
export const resetWinningHunter = (): Promise<unknown> => call('POST', '/__fake/reset');
