/**
 * O webhook de comentários da Meta (M15; ADR-073 ponto 3; INV-004): conferir a assinatura e traduzir o corpo em comentários NORMALIZADOS.
 * Puro: sem I/O. O texto do comentário sai daqui só para a comparação com a palavra; quem chama não o guarda. Quem comentou vira um HASH
 * (HMAC com o segredo do app): serve para contar e deduplicar, não para saber quem é.
 *
 * Formas lidas (documentação da Meta; `verified: false` em `version.ts` até a conta de teste):
 *  - Instagram: `{ object: 'instagram', entry: [{ id, time, changes: [{ field: 'comments', value: { id, text, from: { id }, media: { id } } }] }] }`;
 *  - Página: `{ object: 'page', entry: [{ id, time, changes: [{ field: 'feed', value: { item: 'comment', verb: 'add', comment_id, post_id,
 *    message, from: { id }, created_time } }] }] }`.
 * O que não bate com isso é ignorado (não é erro: a Meta manda outros campos e outros eventos pela mesma assinatura).
 */
import { createHmac, timingSafeEqual } from 'node:crypto';
import { MetaObjectId, type SocialPlatform } from '@homefy/contracts/social';
import { z } from 'zod';
import { META_SOCIAL_MAX_CHANGES, META_SOCIAL_MAX_ENTRIES } from './version';

export function signMetaBody(rawBody: Uint8Array, appSecret: string): string {
  return `sha256=${createHmac('sha256', appSecret).update(rawBody).digest('hex')}`;
}

/** Em tempo constante. Cabeçalho ausente ou de outra forma: falso. */
export function verifyMetaSignature(
  rawBody: Uint8Array,
  header: string | undefined,
  appSecret: string,
): boolean {
  if (!header || !/^sha256=[0-9a-f]{64}$/.test(header)) return false;
  const expected = Buffer.from(signMetaBody(rawBody, appSecret));
  const given = Buffer.from(header);
  return given.length === expected.length && timingSafeEqual(given, expected);
}

/** O hash de quem comentou: HMAC-SHA256 do id com o segredo do app (um id curto de dígitos não se adivinha por força bruta sem o segredo). */
export function commenterHashOf(
  platform: SocialPlatform,
  userId: string,
  appSecret: string,
): string {
  return `h:${createHmac('sha256', appSecret).update(`${platform}:${userId}`).digest('hex')}`;
}

export interface NormalizedComment {
  platform: SocialPlatform;
  /** A conta (IG) ou a Página que recebeu o comentário. */
  accountId: string;
  commentId: string;
  postId: string;
  commenterId: string;
  /** Texto de fora (INV-004): só para comparar com a palavra; NUNCA guardado. */
  text: string;
  commentedAt: Date;
}

const Epoch = z.number().int().positive().safe();
const From = z.object({ id: MetaObjectId });

const IgComment = z.object({
  id: MetaObjectId,
  text: z.string().max(5_000),
  from: From,
  media: z.object({ id: MetaObjectId }),
});
const PageComment = z.object({
  item: z.literal('comment'),
  verb: z.literal('add'),
  comment_id: MetaObjectId,
  post_id: MetaObjectId,
  message: z.string().max(5_000).default(''),
  from: From,
  created_time: Epoch.optional(),
});

const Change = z.object({ field: z.string().max(40), value: z.unknown() });
const Entry = z.object({
  id: MetaObjectId,
  time: Epoch.optional(),
  changes: z.array(Change).max(META_SOCIAL_MAX_CHANGES).default([]),
});
const Body = z.object({
  object: z.enum(['instagram', 'page']),
  entry: z.array(Entry).max(META_SOCIAL_MAX_ENTRIES),
});

/** Segundos ou milissegundos (a Meta usa os dois): sempre uma data. */
const dateOf = (epoch: number | undefined, fallback: Date): Date =>
  epoch === undefined ? fallback : new Date(epoch > 1e12 ? epoch : epoch * 1000);

export class MetaWebhookShapeError extends Error {
  constructor(readonly detail: string) {
    super(`webhook da Meta fora do contrato: ${detail}`);
    this.name = 'MetaWebhookShapeError';
  }
}

/**
 * Do corpo JÁ CONFERIDO aos comentários novos. Ignora o que não é comentário novo e o que a própria conta escreveu (a nossa resposta pública
 * não pode disparar outra DM). Corpo que nem é da forma de cima: `MetaWebhookShapeError` (vira aviso de saúde, nunca DM).
 */
export function parseMetaComments(body: unknown, now: Date): NormalizedComment[] {
  const parsed = Body.safeParse(body);
  if (!parsed.success) {
    throw new MetaWebhookShapeError(
      parsed.error.issues
        .slice(0, 3)
        .map((i) => i.path.join('.') || '(raiz)')
        .join(', '),
    );
  }
  const out: NormalizedComment[] = [];
  for (const entry of parsed.data.entry) {
    const at = dateOf(entry.time, now);
    for (const change of entry.changes) {
      if (parsed.data.object === 'instagram' && change.field === 'comments') {
        const value = IgComment.safeParse(change.value);
        if (!value.success || value.data.from.id === entry.id) continue;
        out.push({
          platform: 'instagram',
          accountId: entry.id,
          commentId: value.data.id,
          postId: value.data.media.id,
          commenterId: value.data.from.id,
          text: value.data.text,
          commentedAt: at,
        });
      } else if (parsed.data.object === 'page' && change.field === 'feed') {
        const value = PageComment.safeParse(change.value);
        if (!value.success || value.data.from.id === entry.id) continue;
        out.push({
          platform: 'facebook',
          accountId: entry.id,
          commentId: value.data.comment_id,
          postId: value.data.post_id,
          commenterId: value.data.from.id,
          text: value.data.message,
          commentedAt: dateOf(value.data.created_time, at),
        });
      }
    }
  }
  return out;
}
