/**
 * Erros do conector do WinningHunter. O `code` é estável (vai para o log e para o evento `health.degraded`); `retryable` diz à fila
 * se vale tentar de novo. As mensagens NUNCA repetem o conteúdo recebido da fonte (dado não confiável, INV-004) nem a chave (INV-008).
 */
import { ExternalServiceError, type ErrorOptions } from '@homefy/core';

export type WinningHunterReason =
  | 'bad_destination'
  | 'bad_request'
  | 'unauthorized'
  | 'rejected'
  | 'credits_exhausted'
  | 'unavailable'
  | 'timeout'
  | 'network'
  | 'bad_response';

export class WinningHunterError extends ExternalServiceError {
  readonly reason: WinningHunterReason;
  readonly status: number | null;

  constructor(
    reason: WinningHunterReason,
    message: string,
    options: ErrorOptions & { retryable?: boolean; status?: number } = {},
  ) {
    super('winninghunter', message, {
      code: `winninghunter.${reason}`,
      retryable: options.retryable ?? false,
      ...(options.cause === undefined ? {} : { cause: options.cause }),
      details: {
        ...options.details,
        ...(options.status === undefined ? {} : { status: options.status }),
      },
    });
    this.reason = reason;
    this.status = options.status ?? null;
  }
}

/**
 * De um status HTTP ao motivo. 402 e 429 são crédito/cota esgotada: o laço de descoberta (T-522) os traduz em "lote menor com o
 * motivo" em vez de insistir e gastar (ADR-044 §6.5, INV-011).
 */
export function reasonForStatus(status: number): WinningHunterReason {
  if (status === 401 || status === 403) return 'unauthorized';
  if (status === 402 || status === 429) return 'credits_exhausted';
  if (status === 408 || status >= 500) return 'unavailable';
  return 'rejected';
}

export const isWinningHunterError = (e: unknown): e is WinningHunterError =>
  e instanceof WinningHunterError;
