/**
 * O conector de ESCRITA do comentário → direct (M15; ADR-073 ponto 5; INV-001). É o único código que usa o token da Página da Meta, e só o
 * `alfred-executor` o importa (regra de lint `connectors/meta-social/writer*`).
 *
 * Faz UMA coisa: a resposta privada a um comentário. (E o "testar conexão": `GET {id da Página}?fields=id`, que só lê.) `POST {graph}/{v26.0}/{id}/messages` com `recipient.comment_id` e o texto, onde `id` é o
 * da conta do Instagram (comentário no Instagram) ou o da Página (comentário no Facebook). O token vai no cabeçalho `Authorization`, nunca na
 * URL (que acaba em log). Não sabe ler conversa, apagar mensagem nem comentar em público.
 *
 * Esta camada NÃO tenta de novo; os erros dizem se repetir adianta (`retryable`). Da resposta só o `message_id` é lido (INV-004).
 */
import type { SocialPlatform } from '@homefy/contracts/social';
import { z } from 'zod';
import { MetaSocialError } from './errors';
import { GRAPH_API_ORIGIN, GRAPH_API_VERSION } from './version';

export type FetchApi = (url: string, init: RequestInit) => Promise<Response>;

export interface PrivateReplyInput {
  platform: SocialPlatform;
  /** O id do comentário na Meta (só dígitos, e `_` no Facebook). */
  commentId: string;
  text: string;
}

export interface PrivateReplyResult {
  messageId: string | null;
}

export interface MetaSocialWriter {
  readonly mode: 'fake' | 'real';
  sendPrivateReply(input: PrivateReplyInput): Promise<PrivateReplyResult>;
  /** O "testar conexão" (ADR-053): lê o id da Página com o token. Nada é escrito. */
  checkPage(): Promise<void>;
}

export interface MetaSocialWriterOptions {
  mode: 'fake' | 'real';
  /** O token de acesso da Página. Contém segredo: nunca registrar. */
  pageToken: string;
  /** O id da Página do Facebook (responde aos comentários dela). */
  pageId: string;
  /** O id da conta profissional do Instagram ligada à Página (responde aos comentários dela). */
  igUserId: string;
  origin?: string;
  timeoutMs?: number;
  fetch?: FetchApi;
}

const DEFAULT_TIMEOUT_MS = 15_000;
const MAX_TEXT = 1_000;
const ID = /^[0-9]{1,32}(_[0-9]{1,32})?$/;

const SendResponse = z.looseObject({ message_id: z.string().min(1).max(200).optional() });
const ErrorResponse = z.looseObject({
  error: z.looseObject({ code: z.number().optional(), error_subcode: z.number().optional() }),
});

/** Códigos da Graph API que pedem "tente depois": limites de chamada e falha temporária. */
const TRANSIENT_CODES = new Set([1, 2, 4, 17, 32, 341, 613]);
/** Token inválido ou sem permissão. */
const AUTH_CODES = new Set([10, 102, 190, 200, 294]);

/** Da recusa da Graph API ao erro do conector. A mensagem é do Alfred, nunca o que a Meta disse (INV-004). */
function refusal(status: number, json: unknown, rejected: string): MetaSocialError {
  const code = ErrorResponse.safeParse(json).data?.error.code;
  if (status === 429 || status >= 500 || (code !== undefined && TRANSIENT_CODES.has(code))) {
    return new MetaSocialError('unavailable', 'A Meta pediu para tentar depois.', {
      retryable: true,
      status,
    });
  }
  if (status === 401 || status === 403 || (code !== undefined && AUTH_CODES.has(code))) {
    return new MetaSocialError(
      'unauthorized',
      'A Meta recusou o token da Página (vencido ou sem a permissão de mensagens).',
      { status },
    );
  }
  return new MetaSocialError('rejected', rejected, { status });
}

export function createMetaSocialWriter(options: MetaSocialWriterOptions): MetaSocialWriter {
  const origin = options.origin ?? GRAPH_API_ORIGIN;
  const doFetch: FetchApi = options.fetch ?? ((url, init) => fetch(url, init));
  const timeoutMs = options.timeoutMs ?? DEFAULT_TIMEOUT_MS;
  for (const [name, id] of [
    ['pageId', options.pageId],
    ['igUserId', options.igUserId],
  ] as const) {
    if (!ID.test(id)) throw new Error(`meta-social: ${name} inválido`);
  }

  async function call(
    path: string,
    init: { method: 'GET' | 'POST'; headers?: Record<string, string>; body?: string },
  ): Promise<{ response: Response; json: unknown }> {
    let response: Response;
    try {
      response = await doFetch(`${origin}/${GRAPH_API_VERSION}/${path}`, {
        ...init,
        headers: {
          ...init.headers,
          authorization: `Bearer ${options.pageToken}`,
        },
        signal: AbortSignal.timeout(timeoutMs),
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

  return {
    mode: options.mode,
    async sendPrivateReply(input) {
      if (!ID.test(input.commentId)) {
        throw new MetaSocialError('rejected', 'O id do comentário não é um id da Meta.');
      }
      const text = input.text.trim();
      if (text === '' || text.length > MAX_TEXT) {
        throw new MetaSocialError('rejected', 'A mensagem está vazia ou longa demais.');
      }
      const accountId = input.platform === 'instagram' ? options.igUserId : options.pageId;
      const { response, json } = await call(`${accountId}/messages`, {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify({ recipient: { comment_id: input.commentId }, message: { text } }),
      });
      if (response.ok) {
        const parsed = SendResponse.safeParse(json);
        if (!parsed.success) {
          throw new MetaSocialError('bad_response', 'A Meta respondeu num formato inesperado.', {
            status: response.status,
          });
        }
        return { messageId: parsed.data.message_id ?? null };
      }
      throw refusal(
        response.status,
        json,
        'A Meta recusou esta resposta (o comentário pode ter passado do prazo, sido apagado ou já respondido).',
      );
    },
    async checkPage() {
      const { response, json } = await call(`${options.pageId}?fields=id`, { method: 'GET' });
      if (!response.ok)
        throw refusal(response.status, json, 'A Meta não reconheceu a Página com este token.');
    },
  };
}
