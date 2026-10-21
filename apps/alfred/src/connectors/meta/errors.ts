/**
 * Erros do conector da Meta. O `code` é estável (vai para o log e para o evento `health.degraded`); `retryable` diz à fila se vale tentar
 * de novo. As mensagens NUNCA repetem o conteúdo recebido da plataforma (dado não confiável, INV-004) nem o token (INV-008).
 */
import { ExternalServiceError, type ErrorOptions } from '@homefy/core';

export type MetaReason =
  | 'bad_destination'
  | 'bad_request'
  | 'unauthorized'
  | 'rejected'
  | 'rate_limited'
  | 'unavailable'
  | 'timeout'
  | 'network'
  | 'bad_response'
  /** Uma ferramenta usada mudou de nome ou de esquema em relação ao `tools.lock.json` (INV-007): as escritas desligam. */
  | 'tool_drift'
  /** O lock ainda não foi provado contra a plataforma real (`verified: false`): o modo real não liga as escritas. */
  | 'lock_unverified'
  /** A plataforma recusou criar algo que não nasce pausado, ou devolveu um estado ativo no que acabou de criar (INV-006). */
  | 'not_paused';

export class MetaError extends ExternalServiceError {
  readonly reason: MetaReason;
  readonly status: number | null;

  constructor(
    reason: MetaReason,
    message: string,
    options: ErrorOptions & { retryable?: boolean; status?: number } = {},
  ) {
    super('meta', message, {
      code: `meta.${reason}`,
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

export function reasonForStatus(status: number): MetaReason {
  if (status === 401 || status === 403) return 'unauthorized';
  if (status === 429) return 'rate_limited';
  if (status === 408 || status >= 500) return 'unavailable';
  return 'rejected';
}

export const isMetaError = (e: unknown): e is MetaError => e instanceof MetaError;
