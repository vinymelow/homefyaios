/**
 * Erros HTTP no formato `application/problem+json` (RFC 9457), com `code` estável (IMPLEMENTATION.md §11.1).
 *
 * Regras:
 *  - quem decide o tratamento é a `kind` do erro (core/errors.ts), nunca o texto da mensagem;
 *  - 4xx devolve a mensagem que o nosso código escreveu para o chamador; 5xx devolve texto genérico e o erro
 *    verdadeiro vai só para o log, com o `instance` (id da requisição) para cruzar os dois;
 *  - o corpo da requisição nunca é devolvido no erro (pode conter segredos);
 *  - nunca há stack trace na resposta.
 */
import { AppError, type ErrorKind } from '@homefy/core';
import type { FastifyError, FastifyInstance, FastifyReply, FastifyRequest } from 'fastify';
import { ZodError } from 'zod';

export const PROBLEM_CONTENT_TYPE = 'application/problem+json; charset=utf-8';

export interface Problem {
  type: string;
  title: string;
  status: number;
  code: string;
  detail?: string;
  /** Id da requisição (também no cabeçalho `X-Request-Id` e em todas as linhas de log dela). */
  instance?: string;
  errors?: { path: string; message: string }[];
  [extension: string]: unknown;
}

const KIND_STATUS: Record<ErrorKind, number> = {
  validation: 400,
  not_found: 404,
  conflict: 409,
  unauthorized: 401,
  forbidden: 403,
  policy_denied: 422,
  killswitch: 423,
  external: 502,
  invariant: 500,
};

const KIND_TITLE: Record<ErrorKind, string> = {
  validation: 'Requisição inválida',
  not_found: 'Não encontrado',
  conflict: 'Conflito',
  unauthorized: 'Autenticação necessária',
  forbidden: 'Acesso negado',
  policy_denied: 'Negado pela política',
  killswitch: 'Kill switch ativo',
  external: 'Falha em serviço externo',
  invariant: 'Erro interno',
};

const GENERIC_DETAIL_5XX = 'Ocorreu um erro. Informe o identificador desta requisição ao operador.';

export const problemType = (code: string): string => `urn:homefy:problem:${code}`;

export function problemFor(
  status: number,
  code: string,
  title: string,
  extra: Partial<Problem> = {},
): Problem {
  return { type: problemType(code), title, status, code, ...extra };
}

const issuePath = (path: readonly PropertyKey[]): string =>
  path.length === 0 ? '(corpo)' : path.map(String).join('.');

/** Converte qualquer valor lançado em Problem. Também devolve o erro original para o log. */
export function toProblem(error: unknown): Problem {
  if (error instanceof ZodError) {
    return problemFor(400, 'validation.failed', KIND_TITLE.validation, {
      detail: 'Os dados enviados não passaram na validação.',
      errors: error.issues.map((i) => ({ path: issuePath(i.path), message: i.message })),
    });
  }
  if (error instanceof AppError) {
    const status = KIND_STATUS[error.kind];
    const extension = publicDetails(error);
    return problemFor(status, error.code, KIND_TITLE[error.kind], {
      detail: status >= 500 ? GENERIC_DETAIL_5XX : error.message,
      ...extension,
    });
  }
  const fastify = error as Partial<FastifyError> | null;
  const status = fastify?.statusCode;
  if (typeof status === 'number' && status >= 400 && status < 500) {
    return problemFor(status, fastifyCode(status), fastifyTitle(status), {
      detail: status === 400 ? 'Requisição malformada.' : undefined,
    });
  }
  return problemFor(500, 'internal', KIND_TITLE.invariant, { detail: GENERIC_DETAIL_5XX });
}

/** Campos de `details` que o chamador pode ver. Lista fechada, para um `details` novo nunca vazar por acidente. */
function publicDetails(error: AppError): Record<string, unknown> {
  const out: Record<string, unknown> = {};
  if (error.kind === 'killswitch' && typeof error.details.level === 'number')
    out.level = error.details.level;
  if (error.kind === 'policy_denied' && Array.isArray(error.details.ruleIds))
    out.ruleIds = error.details.ruleIds;
  if (typeof error.details.retryAfterSeconds === 'number')
    out.retryAfterSeconds = error.details.retryAfterSeconds;
  return out;
}

function fastifyCode(status: number): string {
  switch (status) {
    case 400:
      return 'request.malformed';
    case 404:
      return 'route.not_found';
    case 405:
      return 'route.method_not_allowed';
    case 413:
      return 'request.too_large';
    case 415:
      return 'request.unsupported_media_type';
    case 429:
      return 'rate_limited';
    default:
      return `http.${status}`;
  }
}

function fastifyTitle(status: number): string {
  switch (status) {
    case 400:
      return KIND_TITLE.validation;
    case 404:
      return KIND_TITLE.not_found;
    case 405:
      return 'Método não permitido';
    case 413:
      return 'Corpo grande demais';
    case 415:
      return 'Tipo de conteúdo não suportado';
    case 429:
      return 'Muitas requisições';
    default:
      return 'Requisição recusada';
  }
}

export function sendProblem(
  request: FastifyRequest,
  reply: FastifyReply,
  problem: Problem,
): FastifyReply {
  const body: Problem = { ...problem, instance: request.id };
  void reply.code(body.status).type(PROBLEM_CONTENT_TYPE);
  if (typeof body.retryAfterSeconds === 'number')
    void reply.header('Retry-After', String(body.retryAfterSeconds));
  return reply.send(body);
}

export function registerProblemHandlers(app: FastifyInstance): void {
  app.setErrorHandler((error, request, reply) => {
    const problem = toProblem(error);
    if (problem.status >= 500) {
      request.log.error({ err: error, code: problem.code }, 'requisição falhou');
    } else {
      request.log.info({ code: problem.code, status: problem.status }, 'requisição recusada');
    }
    return sendProblem(request, reply, problem);
  });

  app.setNotFoundHandler((request, reply) =>
    sendProblem(request, reply, problemFor(404, 'route.not_found', KIND_TITLE.not_found)),
  );
}
