/**
 * O comentário que vira DM na API (M15; ADR-073 pontos 2 e 5; T-1606):
 *
 *   GET  /api/social/posts              os posts ligados a um produto, com as contas (comentários com a palavra, DMs, pulos por motivo)
 *   POST /api/social/links              o dono liga UM post a UM produto: abre o cartão `social.link_post` (POL-SOCIAL-001, nível 4)
 *   POST /api/social/links/:id/unlink   o dono desliga: proposta `social.unlink_post` (POL-SOCIAL-002, automática; desligar só reduz risco)
 *
 * A API não fala com a Meta nem grava a ligação (INV-001): ela só cria a PROPOSTA, e quem grava é o X6 depois da política. O link vem do
 * catálogo (`products.handle`) e do molde de `social.yaml`, nunca de quem pede nem do comentário (INV-004).
 */
import { PROPOSAL_CONTRACTS, parseProposalParts } from '@homefy/contracts/proposals';
import { Uuid } from '@homefy/contracts';
import {
  SocialLinkRequest,
  SocialLinkRequested,
  SocialPostsResponse,
  type SocialPostView,
  type SocialSkipReason,
} from '@homefy/contracts/social';
import { ConflictError, NotFoundError, uuidv7 } from '@homefy/core';
import type { Pool, PoolClient } from '@homefy/db';
import type { FastifyInstance } from 'fastify';
import { emit } from '../../ledger/emit';
import { dmsToday } from '../../social/cap';
import { productLinkOf, type SocialConfig } from '../../social/config';
import { runIdempotent } from '../idempotency';

export interface SocialRouteDeps {
  pool: Pool;
  social: SocialConfig;
  /** O fuso do dono: o "hoje" do teto diário. */
  ownerTimeZone: string;
}

const LINK = 'social.link_post' as const;
const UNLINK = 'social.unlink_post' as const;
/** Quanto o cartão de ligar espera pelo dono (o mesmo prazo de POL-SOCIAL-001). */
const LINK_CARD_TTL_SECONDS = 7 * 24 * 3_600;
/** Desligar é automático; um dia basta para a política e o X6. */
const UNLINK_TTL_SECONDS = 24 * 3_600;
/** Os estados em que a proposta ainda vale: abrir outra seria duplicar. */
const OPEN_STATUSES = ['pending_policy', 'allowed', 'awaiting_approval', 'approved', 'executing'];
const PLATFORM_LABEL = { instagram: 'Instagram', facebook: 'Facebook' } as const;

async function openProposal(
  tx: PoolClient,
  actionType: string,
  where: string,
  params: unknown[],
): Promise<string | null> {
  const { rows } = await tx.query<{ id: string }>(
    `SELECT id FROM proposals
      WHERE action_type = $1 AND status::text = ANY($2::text[]) AND ${where}
      ORDER BY created_at DESC LIMIT 1`,
    [actionType, OPEN_STATUSES, ...params],
  );
  return rows[0]?.id ?? null;
}

async function insertOperatorProposal(
  tx: PoolClient,
  input: {
    actionType: typeof LINK | typeof UNLINK;
    target: unknown;
    payload: unknown;
    rationale: string;
    ttlSeconds: number;
  },
): Promise<string> {
  const parts = parseProposalParts(input.actionType, {
    target: input.target,
    payload: input.payload,
  });
  const id = uuidv7();
  const risk = PROPOSAL_CONTRACTS[input.actionType].risk;
  await tx.query(
    `INSERT INTO proposals (id, proposed_by, action_type, target, payload, rationale, risk, money_at_risk_cents, expires_at)
     VALUES ($1, 'operator', $2, $3::jsonb, $4::jsonb, $5, $6, 0, now() + make_interval(secs => $7))`,
    [
      id,
      input.actionType,
      JSON.stringify(parts.target),
      JSON.stringify(parts.payload),
      input.rationale,
      risk,
      input.ttlSeconds,
    ],
  );
  await emit(tx, {
    type: 'proposal.created',
    subject: { type: 'proposal', id },
    actor: 'operator',
    payload: { proposalId: id, actionType: input.actionType, risk },
  });
  return id;
}

interface PostRow {
  id: string;
  platform: 'instagram' | 'facebook';
  post_id: string;
  product_id: string;
  title: string;
  link: string;
  linked_at: Date;
  unlinked_at: Date | null;
  matched: string;
  sent: string;
  skipped_by: Record<string, number> | null;
}

export function registerSocialRoutes(api: FastifyInstance, deps: SocialRouteDeps): void {
  const { pool, social } = deps;

  api.get('/social/posts', async () => {
    const { rows } = await pool.query<PostRow>(
      `SELECT l.id, l.platform, l.post_id, l.product_id, p.title, l.link, l.linked_at, l.unlinked_at,
              (SELECT count(*) FROM social_comments c
                WHERE c.platform = l.platform AND c.post_id = l.post_id AND c.matched
                  AND c.received_at >= l.linked_at
                  AND (l.unlinked_at IS NULL OR c.received_at < l.unlinked_at))::text AS matched,
              (SELECT count(*) FROM social_messages m WHERE m.link_id = l.id AND m.status = 'sent')::text AS sent,
              (SELECT jsonb_object_agg(reason, n) FROM (
                 SELECT m.skip_reason AS reason, count(*)::int AS n FROM social_messages m
                  WHERE m.link_id = l.id AND m.status = 'skipped' GROUP BY m.skip_reason) s) AS skipped_by
         FROM social_post_links l JOIN products p ON p.id = l.product_id
        ORDER BY (l.unlinked_at IS NULL) DESC, l.linked_at DESC
        LIMIT 500`,
    );
    const posts = rows.map((row): SocialPostView => {
      const skippedBy = (row.skipped_by ?? {}) as Partial<Record<SocialSkipReason, number>>;
      return {
        linkId: row.id,
        platform: row.platform,
        postId: row.post_id,
        productId: row.product_id,
        productTitle: row.title.slice(0, 300),
        link: row.link,
        linkedAt: row.linked_at.toISOString(),
        unlinkedAt: row.unlinked_at ? row.unlinked_at.toISOString() : null,
        matched: Number(row.matched),
        sent: Number(row.sent),
        skipped: Object.values(skippedBy).reduce((a, b) => a + b, 0),
        skippedBy,
      };
    });
    return SocialPostsResponse.parse({
      posts,
      sentToday: await dmsToday(pool, deps.ownerTimeZone),
      dailyCap: social.daily_dm_cap,
    });
  });

  api.post('/social/links', async (request, reply) => {
    const body = SocialLinkRequest.parse(request.body);
    // O post é dito pelo id da Meta ou, num Reel do Instagram colado só pelo link, pelo código do link (G-243: o X6 acha o id na aprovação).
    const key = body.postId ?? body.shortcode ?? '';
    return runIdempotent(pool, request, reply, 'POST /api/social/links', body, async (tx) => {
      // Um pedido por vez para o mesmo post: a trava evita dois cartões abertos ao mesmo tempo.
      await tx.query('SELECT pg_advisory_xact_lock(hashtextextended($1, 0))', [
        `social-link:${body.platform}:${key}`,
      ]);
      const active = await tx.query(
        body.postId !== null
          ? `SELECT 1 FROM social_post_links WHERE platform = $1 AND post_id = $2 AND unlinked_at IS NULL`
          : `SELECT 1 FROM social_post_links l JOIN proposals p ON p.id = l.proposal_id
              WHERE l.platform = $1 AND p.target ->> 'shortcode' = $2 AND l.unlinked_at IS NULL`,
        [body.platform, key],
      );
      if (active.rowCount) {
        throw new ConflictError(
          'social.post_already_linked',
          'Este post já está ligado a um produto. Desligue-o antes de ligar outro.',
        );
      }
      const already = await openProposal(
        tx,
        LINK,
        `target ->> 'platform' = $3 AND target ->> '${body.postId !== null ? 'postId' : 'shortcode'}' = $4`,
        [body.platform, key],
      );
      if (already) return { status: 200, body: SocialLinkRequested.parse({ proposalId: already }) };

      const found = await tx.query<{
        title: string;
        handle: string | null;
        shopify_status: string | null;
      }>(`SELECT title, handle, shopify_status FROM products WHERE id = $1`, [body.productId]);
      const product = found.rows[0];
      if (!product) throw new NotFoundError('social.product_not_found', 'Produto não encontrado.');
      // Link para página que não abre é DM inútil: só produto ativo na loja e com endereço (INV-011).
      if (product.shopify_status !== 'ACTIVE' || !product.handle) {
        throw new ConflictError(
          'social.product_not_live',
          'O produto não está ativo na loja (ou não tem endereço). Publique-o antes de ligar o post.',
        );
      }
      const link = productLinkOf(social, {
        handle: product.handle,
        platform: body.platform,
        postId: key,
        utmContent: body.utmContent,
      });
      const proposalId = await insertOperatorProposal(tx, {
        actionType: LINK,
        target:
          body.postId !== null
            ? { type: 'social_post', platform: body.platform, postId: body.postId }
            : { type: 'social_post', platform: 'instagram', shortcode: key },
        payload: { productId: body.productId, link, postUrl: body.postUrl },
        rationale:
          (body.postId !== null
            ? `Ligar o post ${body.postId} do ${PLATFORM_LABEL[body.platform]}`
            : `Ligar o Reel ${key} do Instagram (o Alfred acha o id na conta quando você aprovar)`) +
          ` ao produto "${product.title.slice(0, 120)}". Quem comentar a palavra recebe por DM: ${link}`,
        ttlSeconds: LINK_CARD_TTL_SECONDS,
      });
      return { status: 201, body: SocialLinkRequested.parse({ proposalId }) };
    });
  });

  api.post<{ Params: { id: string } }>('/social/links/:id/unlink', async (request, reply) => {
    const parsed = Uuid.safeParse(request.params.id);
    if (!parsed.success)
      throw new NotFoundError('social.link_not_found', 'Ligação não encontrada.');
    const id = parsed.data;
    return runIdempotent(
      pool,
      request,
      reply,
      'POST /api/social/links/:id/unlink',
      { id },
      async (tx) => {
        await tx.query('SELECT pg_advisory_xact_lock(hashtextextended($1, 0))', [
          `social-unlink:${id}`,
        ]);
        const found = await tx.query<{
          platform: 'instagram' | 'facebook';
          post_id: string;
          unlinked_at: Date | null;
        }>(`SELECT platform, post_id, unlinked_at FROM social_post_links WHERE id = $1`, [id]);
        const row = found.rows[0];
        if (!row) throw new NotFoundError('social.link_not_found', 'Ligação não encontrada.');
        if (row.unlinked_at !== null) {
          throw new ConflictError('social.link_already_unlinked', 'Este post já foi desligado.');
        }
        const already = await openProposal(tx, UNLINK, `payload ->> 'linkId' = $3`, [id]);
        if (already)
          return { status: 200, body: SocialLinkRequested.parse({ proposalId: already }) };
        const proposalId = await insertOperatorProposal(tx, {
          actionType: UNLINK,
          target: { type: 'social_post', platform: row.platform, postId: row.post_id },
          payload: { linkId: id },
          rationale: `Desligar o post ${row.post_id} do ${PLATFORM_LABEL[row.platform]}: novos comentários deixam de receber a DM.`,
          ttlSeconds: UNLINK_TTL_SECONDS,
        });
        return { status: 201, body: SocialLinkRequested.parse({ proposalId }) };
      },
    );
  });
}
