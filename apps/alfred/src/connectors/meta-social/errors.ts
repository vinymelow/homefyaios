/**
 * Erros do conector do comentário → direct (ADR-073). O `code` é estável (log e ação); `retryable` diz ao executor se a fila pode tentar de novo
 * (a Meta aceita UMA resposta por comentário, então repetir depois de um envio que chegou só devolve recusa, nunca uma segunda mensagem). As
 * mensagens nunca repetem o que a Meta devolveu (dado externo, INV-004) nem o token (INV-008).
 */
import { ExternalServiceError } from '@homefy/core';

export type MetaSocialErrorCode =
  | 'timeout'
  | 'network'
  | 'unauthorized' // 401/403 ou erro de token/permissão: o token da Página não vale
  | 'rejected' // a Meta recusou este envio (prazo, comentário apagado, já respondido)
  | 'unavailable' // 429/5xx ou limite de chamadas: tente depois
  | 'bad_response'; // 2xx num formato que o contrato não prevê

export class MetaSocialError extends ExternalServiceError {
  readonly reason: MetaSocialErrorCode;
  readonly status: number | null;

  constructor(
    reason: MetaSocialErrorCode,
    message: string,
    options: { retryable?: boolean; status?: number; cause?: unknown } = {},
  ) {
    super('meta_social', message, {
      code: `meta_social.${reason}`,
      retryable: options.retryable ?? false,
      ...(options.cause === undefined ? {} : { cause: options.cause }),
      details: options.status === undefined ? {} : { status: options.status },
    });
    this.reason = reason;
    this.status = options.status ?? null;
  }
}

export const isMetaSocialError = (e: unknown): e is MetaSocialError => e instanceof MetaSocialError;
