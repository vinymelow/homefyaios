/**
 * A Meta das DMs vista pelo teste (M15; T-1611): o que o executor (o X6) ENVIOU de fato (a verdade independente do que o Alfred diz), as
 * falhas injetadas e a entrega do comentário ao `alfred-api` como a Meta faria: corpo JSON BRUTO assinado com o HMAC-SHA256 (hex) do segredo
 * do app em `X-Hub-Signature-256`. A assinatura é calculada AQUI, por conta própria, e não com o código da Alfred: se os dois discordarem
 * sobre o algoritmo, o teste falha em vez de passar por engano.
 */
import { createHmac } from 'node:crypto';
import {
  ALFRED_URL,
  FAKE_META_SOCIAL_URL,
  META_SOCIAL_APP_SECRET,
  META_SOCIAL_IG_USER_ID,
} from './env';

export interface SocialDm {
  pageId: string;
  commentId: string;
  text: string;
  tokenLast4: string;
}
export interface SocialReply {
  commentId: string;
  edge: 'replies' | 'comments';
  text: string;
  id: string;
}
export interface SocialState {
  dms: SocialDm[];
  replies: SocialReply[];
  refused: { path: string; status: number }[];
  /** Quantas páginas de mídias o X6 leu (G-243: achar o id do Reel colado só pelo link). */
  mediaReads: number;
}

export async function metaSocialState(): Promise<SocialState> {
  const response = await fetch(`${FAKE_META_SOCIAL_URL}/__fake/state`);
  if (!response.ok) throw new Error(`a Meta falsa das DMs respondeu ${response.status}`);
  return (await response.json()) as SocialState;
}

export async function resetMetaSocial(): Promise<void> {
  await fetch(`${FAKE_META_SOCIAL_URL}/__fake/reset`, { method: 'POST' });
}

/** As publicações da conta do Instagram na Meta falsa (G-243): o X6 acha nelas o id do Reel colado só pelo link. */
export async function seedMetaMedia(media: { id: string; shortcode: string }[]): Promise<void> {
  const response = await fetch(`${FAKE_META_SOCIAL_URL}/__fake/media`, {
    method: 'POST',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify({ media }),
  });
  if (!response.ok) throw new Error(`as mídias não foram gravadas: ${response.status}`);
}

/** A próxima DM falha: recusa da Meta (HTTP 4xx) ou resposta 200 fora do contrato. */
export async function failNextDm(kind: 'http' | 'bad_body', status = 400): Promise<void> {
  const response = await fetch(`${FAKE_META_SOCIAL_URL}/__fake/faults`, {
    method: 'POST',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify({ target: 'dm', kind, status }),
  });
  if (!response.ok) throw new Error(`a falha não foi armada: ${response.status}`);
}

export interface CommentDelivery {
  commentId: string;
  postId: string;
  text: string;
  /** Quem comentou (só dígitos). */
  from?: string;
  /** Quando o comentário foi feito; o padrão é agora. */
  at?: Date;
  /** Falsificação: assina com outro segredo. */
  secret?: string;
  /** Falsificação: sem o cabeçalho de assinatura. */
  unsigned?: boolean;
}

export interface CommentReceived {
  status: number;
  body: {
    received?: number;
    matched?: number;
    duplicates?: number;
    ignored?: number;
    code?: string;
  };
}

/** O corpo de um comentário novo no Instagram, na forma que a Meta manda (`object: instagram`, `field: comments`). */
export const igCommentBody = (c: CommentDelivery): unknown => ({
  object: 'instagram',
  entry: [
    {
      id: META_SOCIAL_IG_USER_ID,
      time: Math.floor((c.at ?? new Date()).getTime() / 1000),
      changes: [
        {
          field: 'comments',
          value: {
            id: c.commentId,
            text: c.text,
            from: { id: c.from ?? '900000000000001', username: 'cliente_teste' },
            media: { id: c.postId, media_product_type: 'REELS' },
          },
        },
      ],
    },
  ],
});

/** Entrega o comentário ao `alfred-api` (`POST /webhooks/meta/social`), como a Meta faria. */
export async function deliverComment(c: CommentDelivery): Promise<CommentReceived> {
  const raw = JSON.stringify(igCommentBody(c));
  const headers: Record<string, string> = { 'content-type': 'application/json' };
  if (!c.unsigned) {
    headers['x-hub-signature-256'] = `sha256=${createHmac(
      'sha256',
      c.secret ?? META_SOCIAL_APP_SECRET(),
    )
      .update(raw)
      .digest('hex')}`;
  }
  const response = await fetch(`${ALFRED_URL}/webhooks/meta/social`, {
    method: 'POST',
    headers,
    body: raw,
  });
  const text = await response.text();
  let body: CommentReceived['body'] = {};
  try {
    body = JSON.parse(text) as CommentReceived['body'];
  } catch {
    // corpo que não é JSON: fica vazio
  }
  return { status: response.status, body };
}
