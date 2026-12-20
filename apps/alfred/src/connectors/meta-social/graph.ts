/**
 * O pedaço comum da Graph API para o comentário → direct (ADR-073) e a lista de posts (ADR-074): a chamada com o token no cabeçalho (nunca na URL,
 * que acaba em log), o prazo, e a tradução da recusa da Meta para o erro do conector. A mensagem é sempre do Alfred, nunca o que a Meta disse
 * (INV-004). Não tem token nenhum: quem chama passa o seu (o de escrita só existe no executor, INV-001).
 */
import { z } from 'zod';
import { MetaSocialError } from './errors';
import { GRAPH_API_VERSION } from './version';

export type FetchApi = (url: string, init: RequestInit) => Promise<Response>;

export const DEFAULT_TIMEOUT_MS = 15_000;
/** Um id da Meta: só dígitos, e no Facebook `<página>_<post>`. */
export const META_ID = /^[0-9]{1,32}(_[0-9]{1,32})?$/;

const ErrorResponse = z.looseObject({
  error: z.looseObject({ code: z.number().optional(), error_subcode: z.number().optional() }),
});

/** Códigos da Graph API que pedem "tente depois": limites de chamada e falha temporária. */
const TRANSIENT_CODES = new Set([1, 2, 4, 17, 32, 341, 613]);
/** Token inválido ou sem permissão. */
const AUTH_CODES = new Set([10, 102, 190, 200, 294]);

export interface GraphClientOptions {
  origin: string;
  /** Contém segredo: nunca registrar. */
  token: string;
  timeoutMs: number;
  fetch: FetchApi;
}

export interface GraphRequest {
  method: 'GET' | 'POST';
  headers?: Record<string, string>;
  body?: string;
}

export async function graphCall(
  options: GraphClientOptions,
  path: string,
  init: GraphRequest,
): Promise<{ response: Response; json: unknown }> {
  let response: Response;
  try {
    response = await options.fetch(`${options.origin}/${GRAPH_API_VERSION}/${path}`, {
      ...init,
      headers: { ...init.headers, authorization: `Bearer ${options.token}` },
      signal: AbortSignal.timeout(options.timeoutMs),
    });
  } catch (error) {
    const timedOut = error instanceof Error && error.name === 'TimeoutError';
    throw new MetaSocialError(
      timedOut ? 'timeout' : 'network',
      timedOut ? 'A Meta não respondeu a tempo.' : 'Não consegui falar com a Meta.',
      { retryable: true, cause: error },
    );
  }
  const json: unknown = await response.json().catch(() => null);
  return { response, json };
}

/** Da recusa da Graph API ao erro do conector. */
export function refusal(
  status: number,
  json: unknown,
  messages: { unauthorized: string; rejected: string },
): MetaSocialError {
  const code = ErrorResponse.safeParse(json).data?.error.code;
  if (status === 429 || status >= 500 || (code !== undefined && TRANSIENT_CODES.has(code))) {
    return new MetaSocialError('unavailable', 'A Meta pediu para tentar depois.', {
      retryable: true,
      status,
    });
  }
  if (status === 401 || status === 403 || (code !== undefined && AUTH_CODES.has(code))) {
    return new MetaSocialError('unauthorized', messages.unauthorized, { status });
  }
  return new MetaSocialError('rejected', messages.rejected, { status });
}
