/**
 * Erros tipados. O `code` é estável (vai para o `problem+json` e para logs); a `kind` decide o tratamento
 * (status HTTP, retentativa, alerta). Quem captura decide pela `kind`, nunca pela mensagem.
 */
export type ErrorKind =
  | 'validation'
  | 'not_found'
  | 'conflict'
  | 'unauthorized'
  | 'forbidden'
  | 'policy_denied'
  | 'killswitch'
  | 'external'
  | 'invariant';

export interface ErrorOptions {
  cause?: unknown;
  details?: Record<string, unknown>;
}

export class AppError extends Error {
  readonly kind: ErrorKind;
  readonly code: string;
  readonly details: Record<string, unknown>;

  constructor(kind: ErrorKind, code: string, message: string, options: ErrorOptions = {}) {
    super(message, options.cause === undefined ? undefined : { cause: options.cause });
    this.name = new.target.name;
    this.kind = kind;
    this.code = code;
    this.details = options.details ?? {};
  }
}

/** Entrada inválida: o chamador pode corrigir. */
export class ValidationError extends AppError {
  constructor(code: string, message: string, options?: ErrorOptions) {
    super('validation', code, message, options);
  }
}

export class NotFoundError extends AppError {
  constructor(code: string, message: string, options?: ErrorOptions) {
    super('not_found', code, message, options);
  }
}

/** Estado incompatível com o pedido (duplicata, versão antiga, chave de idempotência reutilizada). */
export class ConflictError extends AppError {
  constructor(code: string, message: string, options?: ErrorOptions) {
    super('conflict', code, message, options);
  }
}

/** Sem identidade válida. */
export class UnauthorizedError extends AppError {
  constructor(code: string, message: string, options?: ErrorOptions) {
    super('unauthorized', code, message, options);
  }
}

/** Identidade válida, mas sem permissão (ou sem a confirmação forte exigida). */
export class ForbiddenError extends AppError {
  constructor(code: string, message: string, options?: ErrorOptions) {
    super('forbidden', code, message, options);
  }
}

/** O motor de políticas negou. Carrega as regras que decidiram. */
export class PolicyDeniedError extends AppError {
  readonly ruleIds: readonly string[];

  constructor(ruleIds: readonly string[], message: string, options?: ErrorOptions) {
    super('policy_denied', 'policy.denied', message, {
      ...options,
      details: { ...options?.details, ruleIds: [...ruleIds] },
    });
    this.ruleIds = ruleIds;
  }
}

/** O kill switch está em um nível que bloqueia esta operação (INV-014). */
export class KillSwitchEngagedError extends AppError {
  readonly level: number;

  constructor(level: number, message = `kill switch no nível ${level}`, options?: ErrorOptions) {
    super('killswitch', 'killswitch.engaged', message, {
      ...options,
      details: { ...options?.details, level },
    });
    this.level = level;
  }
}

/** Falha de um serviço externo (Shopify, Meta, Anthropic…). `retryable` orienta a fila. */
export class ExternalServiceError extends AppError {
  readonly service: string;
  readonly retryable: boolean;

  constructor(
    service: string,
    message: string,
    options: ErrorOptions & { retryable?: boolean; code?: string } = {},
  ) {
    super('external', options.code ?? `external.${service}`, message, {
      ...options,
      details: { ...options.details, service },
    });
    this.service = service;
    this.retryable = options.retryable ?? false;
  }
}

/** Bug: algo que "não pode acontecer" aconteceu. Nunca é culpa do chamador. */
export class InvariantError extends AppError {
  constructor(message: string, options?: ErrorOptions) {
    super('invariant', 'invariant.violated', message, options);
  }
}

export const isAppError = (e: unknown): e is AppError => e instanceof AppError;

/** Mensagem segura de qualquer valor lançado. */
export function errorMessage(e: unknown): string {
  if (e instanceof Error) return e.message;
  if (typeof e === 'string') return e;
  return 'erro desconhecido';
}

/** Exaustividade em `switch`: se um caso novo surgir, o compilador acusa; em runtime, falha alto. */
export function assertNever(value: never, what = 'valor'): never {
  throw new InvariantError(`${what} inesperado: ${JSON.stringify(value)}`);
}
