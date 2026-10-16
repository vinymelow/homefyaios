/**
 * Erros do conector da Ultravox. O `code` é estável (vai para o log); `retryable` diz a quem chama se tentar de novo adianta. As
 * mensagens nunca repetem o corpo recebido da Ultravox (dado externo, INV-004) nem a chave (INV-008).
 */
import { ExternalServiceError, type ErrorOptions } from '@homefy/core';

export type UltravoxErrorCode =
  | 'bad_destination' // a chamada tentou sair do endereço e do caminho configurados
  | 'bad_request' // o corpo que o Alfred ia enviar foge do schema fixado
  | 'timeout'
  | 'network'
  | 'unauthorized' // 401/403: a chave não vale
  | 'rejected' // 400/404/422: o pedido não serve e repetir não muda
  | 'unavailable' // 408/429/5xx: tente depois
  | 'bad_response'; // 2xx num formato que o contrato não prevê

export class UltravoxError extends ExternalServiceError {
  readonly reason: UltravoxErrorCode;
  readonly status: number | null;

  constructor(
    reason: UltravoxErrorCode,
    message: string,
    options: ErrorOptions & { retryable?: boolean; status?: number } = {},
  ) {
    super('ultravox', message, {
      code: `ultravox.${reason}`,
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

export const isUltravoxError = (e: unknown): e is UltravoxError => e instanceof UltravoxError;

/** O que um status HTTP de erro quer dizer para quem chama: a chave não vale, tente depois, ou o pedido não serve. */
export function reasonForStatus(status: number): 'unauthorized' | 'unavailable' | 'rejected' {
  if (status === 401 || status === 403) return 'unauthorized';
  if (status === 408 || status === 429 || status >= 500) return 'unavailable';
  return 'rejected';
}
