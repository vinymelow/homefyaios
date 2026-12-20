/**
 * O comentário → direct na API do Jarvis (M15; ADR-073 ponto 3; IMPLEMENTATION.md §11.2):
 *
 *   GET  /api/social                        as palavras, os posts PUBLICADOS (ADR-074), os ligados, os com "I want" ainda SEM produto e o envio
 *                                           das últimas 24 h
 *   POST /api/social/posts/refresh          "Atualizar agora": pede ao agendador que leia os posts publicados (ADR-074)
 *   POST /api/social/links                  o dono liga um post a um produto (ligar de novo troca o produto e reativa)
 *   POST /api/social/links/:id/deactivate   o dono desliga a ligação: comentários novos do post não recebem link
 *
 * Ligar é a aprovação do dono (POL-SOCIAL-001): o evento `social.post.linked` acorda o vigia social, que responde os comentários do post ainda
 * no prazo. A API não fala com a Meta (INV-001). Nunca apaga uma ligação (INV-006): desligar só marca `active = false`.
 */
import {
  SocialLinkRequest,
  SocialLinkSaved,
  SocialLinkView,
  SocialOverview,
  SocialPostsRefreshed,
  type SocialMediaKind,
  type SocialPlatform,
} from '@homefy/contracts/social';
import { Uuid } from '@homefy/contracts';
import { NotFoundError, uuidv7 } from '@homefy/core';
import type { Pool, Queryable } from '@homefy/db';
import type { FastifyInstance } from 'fastify';
import { emit } from '../../ledger/emit';
import type { SocialConfig } from '../../social/config';
import { runIdempotent } from '../idempotency';

export interface SocialRouteDeps {
  pool: Pool;
  /** `knowledge/ops/social.yaml` (lido no boot). */
  social: SocialConfig;
  clock?: () => Date;
}

const MAX_LINKS = 200;
const MAX_UNLINKED = 100;
const MAX_POSTS = 100;
/** Dois "Atualizar agora" dentro deste intervalo viram um pedido só. */
const REFRESH_DEBOUNCE_SECONDS = 30;

interface PostRow {
  platform: SocialPlatform;
  post_id: string;
  permalink: string | null;
  caption: string;
  media_kind: SocialMediaKind;
  published_at: Date;
  link_id: string | null;
  product_id: string | null;
  product_title: string | null;
  product_live: boolean | null;
  link_active: boolean | null;
  comments: string;
  replied: string;
}

/** Os posts publicados nos últimos `list_days` dias, com a ligação (se houver) e as contagens. */
async function loadPosts(db: Queryable, since: Date) {
  const { rows } = await db.query<PostRow>(
    `SELECT s.platform, s.post_id, s.permalink, s.caption, s.media_kind, s.published_at,
            l.id AS link_id, l.product_id, p.title AS product_title,
            (p.shopify_status = 'ACTIVE' AND p.removed_at IS NULL AND coalesce(p.handle, '') <> '') AS product_live,
            l.active AS link_active,
            (SELECT count(*) FROM social_comments c WHERE c.platform = s.platform AND c.post_id = s.post_id) AS comments,
            (SELECT count(*) FROM social_comments c JOIN social_comment_replies r ON r.comment_id = c.id
              WHERE c.platform = s.platform AND c.post_id = s.post_id) AS replied
       FROM social_posts s
       LEFT JOIN social_post_links l ON l.platform = s.platform AND l.post_id = s.post_id
       LEFT JOIN products p ON p.id = l.product_id
      WHERE s.published_at > $1
      ORDER BY s.published_at DESC
      LIMIT ${MAX_POSTS}`,
    [since],
  );
  return rows.map((r) => ({
    platform: r.platform,
    postId: r.post_id,
    permalink: r.permalink,
    caption: r.caption,
    mediaKind: r.media_kind,
    publishedAt: r.published_at.toISOString(),
    link:
      r.link_id === null
        ? null
        : {
            id: r.link_id,
            productId: r.product_id,
            productTitle: r.product_title,
            productLive: r.product_live === true,
            active: r.link_active === true,
          },
    comments: Number(r.comments),
    replied: Number(r.replied),
  }));
}

/** Se o agendador está lendo os posts (o que ele relatou em `process_integrations`), a última leitura e o último pedido do dono. */
async function loadPostsSync(db: Queryable) {
  const integration = await db.query<{ state: 'on' | 'off'; missing: string[] }>(
    `SELECT state, missing FROM process_integrations
      WHERE process = 'alfred-scheduler' AND integration = 'meta_social_posts'`,
  );
  const synced = await db.query<{ at: Date | null }>(
    `SELECT max(synced_at) AS at FROM social_posts`,
  );
  const requested = await db.query<{ at: Date | null }>(
    `SELECT max(ts) AS at FROM events WHERE type = 'social.posts.sync_requested'`,
  );
  const row = integration.rows[0];
  return {
    state: row?.state ?? 'unknown',
    missing: row?.missing ?? [],
    syncedAt: synced.rows[0]?.at?.toISOString() ?? null,
    requestedAt: requested.rows[0]?.at?.toISOString() ?? null,
  };
}

interface LinkRow {
  id: string;
  platform: SocialPlatform;
  post_id: string;
  product_id: string;
  product_title: string;
  product_live: boolean;
  active: boolean;
  comments: string;
  replied: string;
  updated_at: Date;
}

const LINK_SELECT = `
  SELECT l.id, l.platform, l.post_id, l.product_id, p.title AS product_title,
         (p.shopify_status = 'ACTIVE' AND p.removed_at IS NULL AND coalesce(p.handle, '') <> '') AS product_live,
         l.active, l.updated_at,
         (SELECT count(*) FROM social_comments c WHERE c.platform = l.platform AND c.post_id = l.post_id) AS comments,
         (SELECT count(*) FROM social_comments c JOIN social_comment_replies r ON r.comment_id = c.id
           WHERE c.platform = l.platform AND c.post_id = l.post_id) AS replied
    FROM social_post_links l
    JOIN products p ON p.id = l.product_id`;

const viewOf = (row: LinkRow): SocialLinkView =>
  SocialLinkView.parse({
    id: row.id,
    platform: row.platform,
    postId: row.post_id,
    productId: row.product_id,
    productTitle: row.product_title,
    productLive: row.product_live,
    active: row.active,
    comments: Number(row.comments),
    replied: Number(row.replied),
    updatedAt: row.updated_at.toISOString(),
  });

async function loadLink(db: Queryable, id: string): Promise<SocialLinkView | null> {
  const { rows } = await db.query<LinkRow>(`${LINK_SELECT} WHERE l.id = $1`, [id]);
  return rows[0] ? viewOf(rows[0]) : null;
}

export function registerSocialRoutes(api: FastifyInstance, deps: SocialRouteDeps): void {
  const { pool, social } = deps;
  const clock = deps.clock ?? (() => new Date());
  const since = (): Date => new Date(clock().getTime() - social.reply_window_hours * 3_600_000);

  api.get('/social', async () => {
    const links = await pool.query<LinkRow>(
      `${LINK_SELECT} ORDER BY l.active DESC, l.updated_at DESC LIMIT ${MAX_LINKS}`,
    );
    // Post com "I want" no prazo, sem resposta, sem ligação ativa e sem anúncio conhecido: o dono precisa dizer qual é o produto.
    const unlinked = await pool.query<{
      platform: SocialPlatform;
      post_id: string;
      waiting: string;
      last_comment_at: Date;
    }>(
      `SELECT c.platform, c.post_id, count(*) AS waiting, max(c.commented_at) AS last_comment_at
         FROM social_comments c
        WHERE c.commented_at > $1
          AND NOT EXISTS (SELECT 1 FROM social_comment_replies r WHERE r.comment_id = c.id)
          AND NOT EXISTS (SELECT 1 FROM social_post_links l
                           WHERE l.platform = c.platform AND l.post_id = c.post_id AND l.active)
          AND NOT EXISTS (SELECT 1 FROM ad_entities a
                           WHERE c.ad_id IS NOT NULL AND a.platform = 'meta' AND a.level = 'ad'
                             AND a.external_id = c.ad_id AND a.product_id IS NOT NULL)
        GROUP BY c.platform, c.post_id
        ORDER BY max(c.commented_at) DESC
        LIMIT ${MAX_UNLINKED}`,
      [since()],
    );
    const sent = await pool.query<{ n: string }>(
      `SELECT count(*) AS n FROM social_comment_replies WHERE created_at > $1::timestamptz - interval '24 hours'`,
      [clock().toISOString()],
    );
    const postsSince = new Date(clock().getTime() - social.posts.list_days * 86_400_000);
    return SocialOverview.parse({
      keywords: social.keywords,
      posts: await loadPosts(pool, postsSince),
      postsSync: await loadPostsSync(pool),
      links: links.rows.map(viewOf),
      unlinked: unlinked.rows.map((r) => ({
        platform: r.platform,
        postId: r.post_id,
        waiting: Number(r.waiting),
        lastCommentAt: r.last_comment_at.toISOString(),
      })),
      sentLast24h: Number(sent.rows[0]?.n ?? 0),
      dailyCap: social.max_replies_per_day,
    });
  });

  // "Atualizar agora" (ADR-074): só registra o pedido; quem lê a Meta é o agendador, com o token de leitura (a API não tem token da Meta).
  api.post('/social/posts/refresh', async (request, reply) => {
    return runIdempotent(pool, request, reply, 'POST /api/social/posts/refresh', {}, async (tx) => {
      // O relógio do banco (o mesmo do `ts` do evento), não o do processo.
      const recent = await tx.query<{ ts: Date }>(
        `SELECT ts FROM events WHERE type = 'social.posts.sync_requested'
            AND ts > now() - make_interval(secs => $1)
          ORDER BY ts DESC LIMIT 1`,
        [REFRESH_DEBOUNCE_SECONDS],
      );
      const existing = recent.rows[0];
      if (existing) {
        return {
          status: 202,
          body: SocialPostsRefreshed.parse({ requestedAt: existing.ts.toISOString() }),
        };
      }
      await emit(tx, {
        type: 'social.posts.sync_requested',
        subject: { type: 'social_posts', id: 'published' },
        actor: 'operator',
        payload: {},
      });
      const at = await tx.query<{ now: Date }>('SELECT now() AS now');
      return {
        status: 202,
        body: SocialPostsRefreshed.parse({
          requestedAt: (at.rows[0] as { now: Date }).now.toISOString(),
        }),
      };
    });
  });

  api.post('/social/links', async (request, reply) => {
    const body = SocialLinkRequest.parse(request.body);
    return runIdempotent(pool, request, reply, 'POST /api/social/links', body, async (tx) => {
      const product = await tx.query(`SELECT 1 FROM products WHERE id = $1`, [body.productId]);
      if (!product.rowCount)
        throw new NotFoundError('social.product_not_found', 'Produto não encontrado.');
      const { rows } = await tx.query<{ id: string }>(
        `INSERT INTO social_post_links (id, platform, post_id, product_id, active)
         VALUES ($1, $2, $3, $4, true)
         ON CONFLICT (platform, post_id)
           DO UPDATE SET product_id = EXCLUDED.product_id, active = true, updated_at = now()
         RETURNING id`,
        [uuidv7(), body.platform, body.postId, body.productId],
      );
      const linkId = (rows[0] as { id: string }).id;
      await emit(tx, {
        type: 'social.post.linked',
        subject: { type: 'social_post_link', id: linkId },
        actor: 'operator',
        payload: {
          linkId,
          platform: body.platform,
          postId: body.postId,
          productId: body.productId,
        },
      });
      const waiting = await tx.query<{ n: string }>(
        `SELECT count(*) AS n FROM social_comments c
          WHERE c.platform = $1 AND c.post_id = $2 AND c.commented_at > $3
            AND NOT EXISTS (SELECT 1 FROM social_comment_replies r WHERE r.comment_id = c.id)`,
        [body.platform, body.postId, since()],
      );
      const link = await loadLink(tx, linkId);
      return {
        status: 200,
        body: SocialLinkSaved.parse({ link, willReply: Number(waiting.rows[0]?.n ?? 0) }),
      };
    });
  });

  api.post<{ Params: { id: string } }>('/social/links/:id/deactivate', async (request, reply) => {
    const id = request.params.id;
    if (!Uuid.safeParse(id).success)
      throw new NotFoundError('social.link_not_found', 'Ligação não encontrada.');
    return runIdempotent(
      pool,
      request,
      reply,
      'POST /api/social/links/:id/deactivate',
      { id },
      async (tx) => {
        const { rows } = await tx.query<{ platform: SocialPlatform; post_id: string }>(
          `UPDATE social_post_links SET active = false, updated_at = now()
              WHERE id = $1 AND active RETURNING platform, post_id`,
          [id],
        );
        const changed = rows[0];
        if (changed) {
          await emit(tx, {
            type: 'social.post.unlinked',
            subject: { type: 'social_post_link', id },
            actor: 'operator',
            payload: { linkId: id, platform: changed.platform, postId: changed.post_id },
          });
        }
        const link = await loadLink(tx, id);
        if (!link) throw new NotFoundError('social.link_not_found', 'Ligação não encontrada.');
        return { status: 200, body: link };
      },
    );
  });
}
