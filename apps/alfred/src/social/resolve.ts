/**
 * Qual produto um comentário "I want" leva (M15; ADR-073 ponto 3), e se esse produto pode receber link. O mesmo código serve ao vigia (abrir a
 * proposta), à política (os fatos) e ao executor (montar o link), para os três nunca discordarem.
 *
 *  1. comentário em ANÚNCIO (`ad_id`): o produto do anúncio em `ad_entities`, que o X2 criou com o cartão do dono;
 *  2. post orgânico: a ligação ATIVA do dono em `social_post_links`.
 * Sem nenhum dos dois, `null`: nada sai (INV-011) e o post aparece no Jarvis como "sem produto".
 */
import type { SocialLinkSource, SocialPlatform } from '@homefy/contracts/social';
import type { Queryable } from '@homefy/db';

export interface CommentRow {
  id: string;
  platform: SocialPlatform;
  commentId: string;
  postId: string;
  adId: string | null;
  commentedAt: Date;
}

export interface ResolvedProduct {
  productId: string;
  source: SocialLinkSource;
}

export interface LiveProduct {
  id: string;
  title: string;
  handle: string;
}

export async function loadComment(db: Queryable, id: string): Promise<CommentRow | null> {
  const { rows } = await db.query<{
    id: string;
    platform: SocialPlatform;
    comment_id: string;
    post_id: string;
    ad_id: string | null;
    commented_at: Date;
  }>(
    `SELECT id, platform, comment_id, post_id, ad_id, commented_at FROM social_comments WHERE id = $1`,
    [id],
  );
  const row = rows[0];
  if (!row) return null;
  return {
    id: row.id,
    platform: row.platform,
    commentId: row.comment_id,
    postId: row.post_id,
    adId: row.ad_id,
    commentedAt: row.commented_at,
  };
}

export async function resolveProduct(
  db: Queryable,
  comment: Pick<CommentRow, 'platform' | 'postId' | 'adId'>,
): Promise<ResolvedProduct | null> {
  if (comment.adId !== null) {
    const ad = await db.query<{ product_id: string }>(
      `SELECT product_id FROM ad_entities
        WHERE platform = 'meta' AND level = 'ad' AND external_id = $1 AND product_id IS NOT NULL`,
      [comment.adId],
    );
    const productId = ad.rows[0]?.product_id;
    if (productId) return { productId, source: 'ad' };
  }
  const link = await db.query<{ product_id: string }>(
    `SELECT product_id FROM social_post_links WHERE platform = $1 AND post_id = $2 AND active`,
    [comment.platform, comment.postId],
  );
  const productId = link.rows[0]?.product_id;
  return productId ? { productId, source: 'post' } : null;
}

/** O produto pode receber link: ativo na loja, com `handle`, e não sumiu da Shopify. Senão `null` (nunca o link de um rascunho). */
export async function liveProduct(db: Queryable, productId: string): Promise<LiveProduct | null> {
  const { rows } = await db.query<{ id: string; title: string; handle: string | null }>(
    `SELECT id, title, handle FROM products
      WHERE id = $1 AND shopify_status = 'ACTIVE' AND removed_at IS NULL AND handle IS NOT NULL AND handle <> ''`,
    [productId],
  );
  const row = rows[0];
  if (!row || row.handle === null) return null;
  return { id: row.id, title: row.title, handle: row.handle };
}

/** O comentário ainda está no prazo da resposta privada. */
export const withinWindow = (commentedAt: Date, now: Date, windowHours: number): boolean =>
  now.getTime() - commentedAt.getTime() < windowHours * 3_600_000;

/** Quantas respostas saíram nas últimas 24 h (o teto do dia é uma janela móvel, sem fuso). */
export async function repliesLast24h(db: Queryable, now: Date): Promise<number> {
  const { rows } = await db.query<{ n: string }>(
    `SELECT count(*) AS n FROM social_comment_replies WHERE created_at > $1::timestamptz - interval '24 hours'`,
    [now.toISOString()],
  );
  return Number(rows[0]?.n ?? 0);
}
