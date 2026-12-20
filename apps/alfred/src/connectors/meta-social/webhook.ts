/**
 * O webhook da Meta para o comentário → direct (M15; ADR-073 pontos 1 e 2). Duas peças puras, sem I/O:
 *
 *  - `verifyMetaSignature`: `X-Hub-Signature-256` é `sha256=<hex>` do corpo BRUTO com o segredo do app. Comparação em tempo constante.
 *  - `parseMetaWebhook`: das entregas `instagram` → `comments` e `page` → `feed` (`item: comment`, `verb: add`), devolve SÓ os comentários que
 *    casam com as palavras de `social.yaml`, com os ids que a Meta usa para responder. O texto é lido aqui, comparado e descartado: não sai
 *    desta função (INV-004, §16.2). Comentário da própria conta (a resposta pública do Alfred, ou o dono) nunca casa.
 *
 * Formatos (Graph API v26.0, ver `version.ts`):
 *   instagram: { object: 'instagram', entry: [{ id: <ig_user_id>, time, changes: [{ field: 'comments',
 *               value: { id: <comment_id>, text, from: { id }, media: { id, media_product_type?, ad_id?, original_media_id? } } }] }] }
 *   page:      { object: 'page', entry: [{ id: <page_id>, time, changes: [{ field: 'feed',
 *               value: { item: 'comment', verb: 'add', comment_id, post_id, message, from: { id }, created_time } }] }] }
 */
import { createHmac, timingSafeEqual } from 'node:crypto';
import { MetaObjectId, type SocialPlatform } from '@homefy/contracts/social';
import { matchesKeyword } from '../../social/keyword';

export function signMetaBody(raw: Uint8Array, secret: string): string {
  return `sha256=${createHmac('sha256', secret).update(raw).digest('hex')}`;
}

export function verifyMetaSignature(
  raw: Uint8Array,
  header: string | undefined,
  secret: string,
): boolean {
  if (header === undefined || header === '' || secret === '') return false;
  const expected = Buffer.from(signMetaBody(raw, secret));
  const given = Buffer.from(header.trim().toLowerCase());
  return given.length === expected.length && timingSafeEqual(given, expected);
}

/** Um comentário que casou: só os ids e a hora. */
export interface MatchedComment {
  platform: SocialPlatform;
  commentId: string;
  /** O post (Facebook) ou a mídia (Instagram) comentado. Num anúncio do Instagram, a mídia original, se a Meta disser. */
  postId: string;
  adId: string | null;
  commentedAt: Date;
}

export type MetaWebhookOutcome =
  | { kind: 'malformed' }
  | {
      kind: 'ok';
      matched: MatchedComment[];
      /** Comentários lidos que não casaram (ou eram da própria conta): só a contagem. */
      skipped: number;
    };

const isObject = (v: unknown): v is Record<string, unknown> =>
  typeof v === 'object' && v !== null && !Array.isArray(v);
const str = (v: unknown): string | undefined => (typeof v === 'string' && v !== '' ? v : undefined);
const metaId = (v: unknown): string | undefined => {
  const raw = typeof v === 'number' && Number.isSafeInteger(v) ? String(v) : str(v);
  return raw !== undefined && MetaObjectId.safeParse(raw).success ? raw : undefined;
};

/** Segundos Unix (o `time` da entrega e o `created_time` do Facebook) → data; fora do razoável, a hora de agora. */
function unixDate(value: unknown, now: Date): Date {
  if (typeof value !== 'number' || !Number.isFinite(value)) return now;
  const ms = value > 1e12 ? value : value * 1_000; // a Meta às vezes manda milissegundos no `time`
  const date = new Date(ms);
  // Nada do futuro (relógio torto) nem de antes de 2020: a data só decide o prazo, e o padrão seguro é a hora da chegada.
  if (Number.isNaN(date.getTime()) || date > now || date.getUTCFullYear() < 2020) return now;
  return date;
}

const MAX_CHANGES = 500;

export function parseMetaWebhook(
  body: unknown,
  options: { keywords: readonly string[]; now: Date },
): MetaWebhookOutcome {
  if (!isObject(body) || !Array.isArray(body.entry)) return { kind: 'malformed' };
  const object = body.object;
  if (object !== 'instagram' && object !== 'page') return { kind: 'ok', matched: [], skipped: 0 };
  const platform: SocialPlatform = object === 'instagram' ? 'instagram' : 'facebook';

  const matched: MatchedComment[] = [];
  let skipped = 0;
  let seen = 0;
  for (const entry of body.entry) {
    if (!isObject(entry) || !Array.isArray(entry.changes)) return { kind: 'malformed' };
    const ownId = metaId(entry.id);
    for (const change of entry.changes) {
      if (++seen > MAX_CHANGES) break;
      if (!isObject(change) || !isObject(change.value)) continue;
      const value = change.value;
      const from = isObject(value.from) ? metaId(value.from.id) : undefined;
      if (platform === 'instagram') {
        if (change.field !== 'comments') continue;
        const media = isObject(value.media) ? value.media : {};
        const commentId = metaId(value.id);
        const mediaId = metaId(media.original_media_id) ?? metaId(media.id);
        const text = str(value.text);
        if (commentId === undefined || mediaId === undefined || text === undefined) {
          skipped += 1;
          continue;
        }
        if ((ownId !== undefined && from === ownId) || !matchesKeyword(text, options.keywords)) {
          skipped += 1;
          continue;
        }
        const adId = metaId(media.ad_id);
        matched.push({
          platform,
          commentId,
          postId: mediaId,
          adId: adId !== undefined && /^[0-9]+$/.test(adId) ? adId : null,
          commentedAt: unixDate(entry.time, options.now),
        });
      } else {
        if (change.field !== 'feed' || value.item !== 'comment' || value.verb !== 'add') continue;
        const commentId = metaId(value.comment_id);
        const postId = metaId(value.post_id);
        const text = str(value.message);
        if (commentId === undefined || postId === undefined || text === undefined) {
          skipped += 1;
          continue;
        }
        if ((ownId !== undefined && from === ownId) || !matchesKeyword(text, options.keywords)) {
          skipped += 1;
          continue;
        }
        matched.push({
          platform,
          commentId,
          postId,
          adId: null,
          commentedAt: unixDate(value.created_time ?? entry.time, options.now),
        });
      }
    }
  }
  return { kind: 'ok', matched, skipped };
}
