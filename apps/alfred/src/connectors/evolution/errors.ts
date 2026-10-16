/**
 * Erros do conector da Evolution. O `code` é estável (vai para o log e para o evento `health.degraded`); `retryable` diz ao
 * enviador (X3) se vale a pena tentar de novo. As mensagens nunca repetem o conteúdo recebido da Evolution (dado externo,
 * INV-004) nem a chave (INV-008).
 */
import { ExternalServiceError, type ErrorOptions } from '@homefy/core';

export type EvolutionErrorCode =
  | 'bad_destination' // a chamada tentou sair do endereço e da instância configurados
  | 'timeout'
  | 'network'
  | 'unauthorized' // 401/403: a chave não vale (ou a instância é de outro dono)
  | 'rejected' // 400/404/422: o pedido não serve e repetir não muda
  | 'unavailable' // 408/429/5xx: tente depois
  | 'bad_response'; // 2xx num formato que o contrato não prevê

export class EvolutionError extends ExternalServiceError {
  readonly reason: EvolutionErrorCode;
  readonly status: number | null;

  constructor(
    reason: EvolutionErrorCode,
    message: string,
    options: ErrorOptions & { retryable?: boolean; status?: number } = {},
  ) {
    super('evolution', message, {
      code: `evolution.${reason}`,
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

export const isEvolutionError = (e: unknown): e is EvolutionError => e instanceof EvolutionError;
