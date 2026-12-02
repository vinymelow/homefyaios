/**
 * Cliente da API da Alfred (IMPLEMENTATION.md §11.1). Mesma origem: cookie de sessão simples, sem CORS e sem token no
 * navegador. Toda mudança de estado leva `X-Jarvis: 1` (o navegador acrescenta o `Origin`) e uma `Idempotency-Key`.
 * Toda resposta é validada contra o contrato (zod) de `@homefy/contracts`, o mesmo que a Alfred usa para montá-la.
 */
import type { z } from 'zod';

/** Erro `application/problem+json` (RFC 9457) da Alfred, ou falha de rede. */
export class ApiError extends Error {
  constructor(
    readonly status: number,
    readonly code: string,
    message: string,
    readonly instance?: string,
  ) {
    super(message);
    this.name = 'ApiError';
  }

  get isNetwork(): boolean {
    return this.status === 0;
  }
}

/**
 * Falha cuja mensagem foi escrita para o dono ler (ex.: a passkey que o navegador recusou). É a única classe, além de
 * `ApiError`, cujo texto a tela mostra: qualquer outro erro é técnico e aparece só como "Algo deu errado".
 */
export class UserFacingError extends Error {
  constructor(message: string, options?: ErrorOptions) {
    super(message, options);
    this.name = 'UserFacingError';
  }
}

/** A frase que a tela pode mostrar para um erro: só as mensagens escritas para o dono; o resto é técnico. */
export const errorMessage = (error: unknown): string =>
  error instanceof ApiError || error instanceof UserFacingError
    ? error.message
    : 'Algo deu errado.';

/** Códigos que o Jarvis trata de forma especial. */
export const SESSION_REQUIRED = 'auth.session_required';
export const RECENT_PASSKEY_REQUIRED = 'auth.recent_passkey_required';

let onUnauthorized: (() => void) | null = null;
/** A casca registra o que fazer quando a sessão some no meio do uso (voltar ao login). */
export function setUnauthorizedHandler(handler: (() => void) | null): void {
  onUnauthorized = handler;
}

interface ProblemBody {
  code?: unknown;
  detail?: unknown;
  title?: unknown;
  instance?: unknown;
}

async function toApiError(res: Response): Promise<ApiError> {
  const body = (await res.json().catch(() => null)) as ProblemBody | null;
  const code = typeof body?.code === 'string' ? body.code : `http.${res.status}`;
  const message =
    typeof body?.detail === 'string'
      ? body.detail
      : typeof body?.title === 'string'
        ? body.title
        : `Erro ${res.status}`;
  return new ApiError(
    res.status,
    code,
    message,
    typeof body?.instance === 'string' ? body.instance : undefined,
  );
}

interface RequestOptions {
  /** Reusa a chave ao repetir o MESMO pedido (ex.: depois da confirmação por passkey). */
  idempotencyKey?: string;
  signal?: AbortSignal;
  /** O pedido sobrevive ao fechamento da aba (encerrar a conversa por voz ao sair; o navegador limita o corpo a 64 KB). */
  keepalive?: boolean;
}

async function send<S extends z.ZodType>(
  method: 'GET' | 'POST' | 'PUT',
  path: string,
  schema: S | null,
  body: unknown,
  options: RequestOptions,
): Promise<z.infer<S>> {
  const mutates = method !== 'GET';
  let res: Response;
  try {
    res = await fetch(path, {
      method,
      credentials: 'same-origin',
      cache: 'no-store',
      ...(options.signal ? { signal: options.signal } : {}),
      ...(options.keepalive ? { keepalive: true } : {}),
      headers: {
        accept: 'application/json',
        ...(mutates ? { 'content-type': 'application/json', 'x-jarvis': '1' } : {}),
        ...(mutates && path.startsWith('/api/')
          ? { 'idempotency-key': options.idempotencyKey ?? crypto.randomUUID() }
          : {}),
      },
      ...(mutates ? { body: JSON.stringify(body ?? {}) } : {}),
    });
  } catch (cause) {
    if (cause instanceof DOMException && cause.name === 'AbortError') throw cause;
    throw new ApiError(0, 'network', 'Sem conexão com a Alfred.');
  }

  if (!res.ok) {
    const error = await toApiError(res);
    if (error.code === SESSION_REQUIRED) onUnauthorized?.();
    throw error;
  }
  if (res.status === 204 || schema === null) return undefined as z.infer<S>;
  return schema.parse(await res.json()) as z.infer<S>;
}

export const apiGet = <S extends z.ZodType>(
  path: string,
  schema: S,
  options: RequestOptions = {},
) => send('GET', path, schema, undefined, options);

export const apiPost = <S extends z.ZodType>(
  path: string,
  body: unknown,
  schema: S,
  options: RequestOptions = {},
) => send('POST', path, schema, body, options);

export const apiPut = <S extends z.ZodType>(
  path: string,
  body: unknown,
  schema: S,
  options: RequestOptions = {},
) => send('PUT', path, schema, body, options);

/** POST cuja resposta não importa (204). */
export async function apiPostVoid(
  path: string,
  body: unknown = {},
  options: RequestOptions = {},
): Promise<void> {
  await send('POST', path, null, body, options);
}

/**
 * Envia UM arquivo como corpo cru (ADR-067): o tipo do corpo é o do arquivo, sem multipart. A resposta é validada contra o contrato. Quem
 * decide se o arquivo serve é o servidor (assinatura, tamanho, espaço); a tela só confere antes para não gastar rede à toa.
 */
export async function apiUpload<S extends z.ZodType>(
  path: string,
  file: Blob,
  schema: S,
  options: Pick<RequestOptions, 'signal'> = {},
): Promise<z.infer<S>> {
  let res: Response;
  try {
    res = await fetch(path, {
      method: 'POST',
      credentials: 'same-origin',
      cache: 'no-store',
      ...(options.signal ? { signal: options.signal } : {}),
      headers: {
        accept: 'application/json',
        'content-type': file.type || 'application/octet-stream',
        'x-jarvis': '1',
      },
      body: file,
    });
  } catch (cause) {
    if (cause instanceof DOMException && cause.name === 'AbortError') throw cause;
    throw new ApiError(0, 'network', 'Sem conexão com a Alfred. O arquivo não foi enviado.');
  }
  if (!res.ok) {
    const error = await toApiError(res);
    if (error.code === SESSION_REQUIRED) onUnauthorized?.();
    throw error;
  }
  return schema.parse(await res.json()) as z.infer<S>;
}
