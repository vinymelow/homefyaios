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
import {
  DEFAULT_TIMEOUT_MS,
  graphCall,
  META_ID,
  refusal,
  type FetchApi,
  type GraphRequest,
} from './graph';
import { GRAPH_API_ORIGIN } from './version';

export type { FetchApi } from './graph';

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

const MAX_TEXT = 1_000;

const SendResponse = z.looseObject({ message_id: z.string().min(1).max(200).optional() });

const UNAUTHORIZED = 'A Meta recusou o token da Página (vencido ou sem a permissão de mensagens).';

export function createMetaSocialWriter(options: MetaSocialWriterOptions): MetaSocialWriter {
  const origin = options.origin ?? GRAPH_API_ORIGIN;
  const doFetch: FetchApi = options.fetch ?? ((url, init) => fetch(url, init));
  const timeoutMs = options.timeoutMs ?? DEFAULT_TIMEOUT_MS;
  for (const [name, id] of [
    ['pageId', options.pageId],
    ['igUserId', options.igUserId],
  ] as const) {
    if (!META_ID.test(id)) throw new Error(`meta-social: ${name} inválido`);
  }

  const call = (path: string, init: GraphRequest) =>
    graphCall({ origin, token: options.pageToken, timeoutMs, fetch: doFetch }, path, init);

  return {
    mode: options.mode,
    async sendPrivateReply(input) {
      if (!META_ID.test(input.commentId)) {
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
      throw refusal(response.status, json, {
        unauthorized: UNAUTHORIZED,
        rejected:
          'A Meta recusou esta resposta (o comentário pode ter passado do prazo, sido apagado ou já respondido).',
      });
    },
    async checkPage() {
      const { response, json } = await call(`${options.pageId}?fields=id`, { method: 'GET' });
      if (!response.ok)
        throw refusal(response.status, json, {
          unauthorized: UNAUTHORIZED,
          rejected: 'A Meta não reconheceu a Página com este token.',
        });
    },
  };
}
