/**
 * O escritor de mensagens da Meta (M15; ADR-073 pontos 3 e 6; INV-001, INV-007): só no `alfred-executor`, o único processo com o token da
 * Página que envia (`meta_social.page_token_write`). Faz exatamente duas coisas: a resposta PRIVADA a um comentário (a DM, uma por comentário,
 * até 7 dias depois dele) e a resposta PÚBLICA curta no comentário. NÃO tem método de apagar, de ler conversas, de mandar mensagem a quem não
 * comentou nem de publicar post: o que não existe aqui não acontece por engano.
 *
 * O que a Meta devolve é dado não confiável (INV-004): só o id é lido, conferido pela forma; a frase de erro para o dono é do Alfred.
 */
import { z } from 'zod';
import type { SocialPlatform } from '@homefy/contracts/social';
import { META_GRAPH_ORIGIN, META_SOCIAL_GRAPH_VERSION } from './version';

export type FetchLike = (url: string, init: RequestInit) => Promise<Response>;

/** A resposta fixada da resposta privada: o id da mensagem. Campo a mais é ignorado. */
export const MetaPrivateReplySent = z.object({
  message_id: z.string().regex(/^[A-Za-z0-9_.:-]{1,200}$/),
});
/** A resposta fixada da resposta pública: o id do comentário criado. */
export const MetaPublicReplyPosted = z.object({
  id: z.string().regex(/^[0-9]{1,40}(_[0-9]{1,40})?$/),
});

/** Por que a escrita falhou, em código estável: o motivo para o dono é montado por quem chama. */
export class MetaSocialWriteError extends Error {
  constructor(
    readonly reason: 'unauthorized' | 'rejected' | 'unavailable' | 'unexpected',
    readonly status: number | null,
  ) {
    super(`meta-social ${reason}${status === null ? '' : ` (${status})`}`);
    this.name = 'MetaSocialWriteError';
  }
}

export interface PrivateReplyInput {
  platform: SocialPlatform;
  commentId: string;
  text: string;
}
export interface PublicReplyInput {
  platform: SocialPlatform;
  commentId: string;
  text: string;
}

export interface MetaSocialWriter {
  readonly mode: 'real' | 'fake';
  /** A DM em resposta ao comentário. Devolve o id da mensagem. */
  sendPrivateReply(input: PrivateReplyInput): Promise<string>;
  /** A resposta pública no comentário. Devolve o id do comentário criado (o que se apaga, se o dono quiser). */
  postPublicReply(input: PublicReplyInput): Promise<string>;
}

/** O corpo da resposta privada (forma fixada): o destinatário é o COMENTÁRIO, não a pessoa. */
export const privateReplyBody = (input: PrivateReplyInput): unknown => ({
  recipient: { comment_id: input.commentId },
  message: { text: input.text },
});

/** O caminho da resposta pública: `replies` no Instagram, `comments` na Página. */
export const publicReplyPath = (input: PublicReplyInput): string =>
  `/${META_SOCIAL_GRAPH_VERSION}/${input.commentId}/${input.platform === 'instagram' ? 'replies' : 'comments'}`;

export function createMetaSocialWriter(options: {
  pageId: string;
  pageToken: string;
  fetch?: FetchLike;
  timeoutMs?: number;
  /**
   * A Meta FALSA de rede (`fake-meta-social`, T-1611; INV-013): o mesmo adaptador HTTP, contra `http://host:porta`. Só a monta quem está com
   * `CONNECTORS_MODE=fake` (o config recusa o resto); o envio fica gravado como `fake`.
   */
  fakeOrigin?: string;
}): MetaSocialWriter {
  const call = options.fetch ?? ((url, init) => fetch(url, init));
  const origin = options.fakeOrigin ?? META_GRAPH_ORIGIN;
  const post = async <T>(path: string, body: unknown, shape: z.ZodType<T>): Promise<T> => {
    let res: Response;
    try {
      res = await call(`${origin}${path}`, {
        method: 'POST',
        headers: {
          authorization: `Bearer ${options.pageToken}`,
          'content-type': 'application/json',
          accept: 'application/json',
        },
        body: JSON.stringify(body),
        signal: AbortSignal.timeout(options.timeoutMs ?? 15_000),
        redirect: 'error',
      });
    } catch {
      throw new MetaSocialWriteError('unavailable', null);
    }
    if (res.status === 401 || res.status === 403)
      throw new MetaSocialWriteError('unauthorized', res.status);
    if (res.status >= 500 || res.status === 429)
      throw new MetaSocialWriteError('unavailable', res.status);
    if (!res.ok) throw new MetaSocialWriteError('rejected', res.status);
    const parsed = shape.safeParse(await res.json().catch(() => null));
    if (!parsed.success) throw new MetaSocialWriteError('unexpected', res.status);
    return parsed.data;
  };
  return {
    mode: options.fakeOrigin === undefined ? 'real' : 'fake',
    async sendPrivateReply(input) {
      return (
        await post(
          `/${META_SOCIAL_GRAPH_VERSION}/${options.pageId}/messages`,
          privateReplyBody(input),
          MetaPrivateReplySent,
        )
      ).message_id;
    },
    async postPublicReply(input) {
      return (await post(publicReplyPath(input), { message: input.text }, MetaPublicReplyPosted))
        .id;
    },
  };
}

/** A Meta FALSA, dentro do processo (INV-013): ids determinísticos, sem rede. Guarda o que "enviou", para os testes. */
export function createFakeMetaSocialWriter(): MetaSocialWriter & {
  dms: PrivateReplyInput[];
  replies: PublicReplyInput[];
  /** O próximo envio falha com este motivo (só nos testes). */
  failNext: MetaSocialWriteError | null;
} {
  const dms: PrivateReplyInput[] = [];
  const replies: PublicReplyInput[] = [];
  const writer = {
    mode: 'fake' as const,
    dms,
    replies,
    failNext: null as MetaSocialWriteError | null,
    async sendPrivateReply(input: PrivateReplyInput) {
      if (writer.failNext) {
        const error = writer.failNext;
        writer.failNext = null;
        throw error;
      }
      dms.push(input);
      return `fake_m_${dms.length}`;
    },
    async postPublicReply(input: PublicReplyInput) {
      replies.push(input);
      return String(9_000_000_000 + replies.length);
    },
  };
  return writer;
}
