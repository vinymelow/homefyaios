/**
 * Erros do banco com etiqueta. As funções e gatilhos das migrações levantam mensagens como
 * `PROPOSAL_EXPIRED: 2026-10-10…`; o código reage à etiqueta, nunca ao texto inteiro.
 */
export interface ParsedDbError {
  /** SQLSTATE (ex.: 42501 = permissão negada, 23505 = unicidade). */
  sqlstate: string | undefined;
  /** Primeira palavra em MAIÚSCULAS da mensagem (ex.: PROPOSAL_EXPIRED). */
  tag: string | undefined;
  message: string;
}

export function parseDbError(e: unknown): ParsedDbError {
  const err = e as { code?: unknown; message?: unknown } | null;
  const message = typeof err?.message === 'string' ? err.message : String(e);
  return {
    sqlstate: typeof err?.code === 'string' ? err.code : undefined,
    tag: /^([A-Z][A-Z0-9_]+)(?::|\s|$)/.exec(message)?.[1],
    message,
  };
}

export const PG = {
  insufficientPrivilege: '42501',
  uniqueViolation: '23505',
  checkViolation: '23514',
  integrityConstraint: '23000',
  foreignKeyViolation: '23503',
  invalidParameter: '22023',
} as const;
