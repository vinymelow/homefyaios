/**
 * Erros do armazenamento de mídia (M5; ADR-041, ponto 6). O `reason` é estável (vai para o log e decide o que o X5 faz). As mensagens
 * NUNCA repetem o corpo recebido do armazenamento (XML de erro: dado externo, INV-004) nem as chaves (INV-008).
 */
import { ExternalServiceError, type ErrorOptions } from '@homefy/core';

export type MediaStoreErrorReason =
  | 'bad_key' // a chave do objeto não é do formato que o Alfred gera
  | 'bad_destination' // o endereço do armazenamento não é um endereço permitido
  | 'bad_range' // o intervalo pedido não vale
  | 'unauthorized' // 401/403: a chave não vale ou não tem permissão para isto
  | 'rejected' // 4xx: o pedido não serve e repetir não muda
  | 'unavailable' // 408/429/5xx: tente depois
  | 'timeout'
  | 'network'
  | 'bad_response' // 2xx num formato que o contrato não prevê
  | 'too_large'; // o objeto passa do tamanho máximo que se aceita ler

export class MediaStoreError extends ExternalServiceError {
  readonly reason: MediaStoreErrorReason;
  readonly status: number | null;

  constructor(
    reason: MediaStoreErrorReason,
    message: string,
    options: ErrorOptions & { retryable?: boolean; status?: number } = {},
  ) {
    super('media-store', message, {
      code: `media.${reason}`,
      retryable:
        options.retryable ??
        (reason === 'unavailable' || reason === 'timeout' || reason === 'network'),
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

export const isMediaStoreError = (e: unknown): e is MediaStoreError => e instanceof MediaStoreError;

export function reasonForStatus(status: number): 'unauthorized' | 'unavailable' | 'rejected' {
  if (status === 401 || status === 403) return 'unauthorized';
  if (status === 408 || status === 425 || status === 429 || status >= 500) return 'unavailable';
  return 'rejected';
}
