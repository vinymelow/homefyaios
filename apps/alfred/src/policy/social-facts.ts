/**
 * Os fatos do comentário que vira DM (M15; ADR-073; POL-SOCIAL-001 e POL-SOCIAL-002). O motor os pede quando a proposta chega e de novo quando
 * o dono aprova e quando o X6 executa (§9.4): se o post ganhou outra ligação ou o produto saiu da loja no meio, a aprovação não vale.
 * Regra de ouro (INV-011): fato que não se prova fica AUSENTE.
 */
import {
  SocialLinkPayload,
  SocialPostTarget,
  SocialUnlinkPayload,
} from '@homefy/contracts/proposals';
import type { Queryable } from '@homefy/db';
import type { FactValue } from '@homefy/policy';
import type { FactsDeps, StoredProposal } from './facts';

export async function socialLinkFacts(
  db: Queryable,
  proposal: StoredProposal,
  _deps: FactsDeps,
): Promise<Record<string, FactValue>> {
  const facts: Record<string, FactValue> = {};
  const target = SocialPostTarget.safeParse(proposal.target);
  const payload = SocialLinkPayload.safeParse(proposal.payload);
  if (!target.success || !payload.success) return facts;
  // Alvo só com o código do Reel (G-243): o id ainda não se sabe, então "sem ligação" não se prova (fica AUSENTE, INV-011). Prova-se só o
  // contrário: uma ligação ativa nascida de um cartão com o MESMO código. O índice único do banco segura o resto quando o X6 achar o id.
  const byShortcode = 'shortcode' in target.data;
  const { rows } = await db.query<{ linked: boolean; live: boolean | null }>(
    byShortcode
      ? `SELECT EXISTS (SELECT 1 FROM social_post_links l JOIN proposals p ON p.id = l.proposal_id
                         WHERE l.platform = $1 AND p.target ->> 'shortcode' = $2 AND l.unlinked_at IS NULL) AS linked,
                (SELECT shopify_status = 'ACTIVE' AND coalesce(handle, '') <> '' FROM products WHERE id = $3) AS live`
      : `SELECT EXISTS (SELECT 1 FROM social_post_links
                         WHERE platform = $1 AND post_id = $2 AND unlinked_at IS NULL) AS linked,
                (SELECT shopify_status = 'ACTIVE' AND coalesce(handle, '') <> '' FROM products WHERE id = $3) AS live`,
    [
      target.data.platform,
      'shortcode' in target.data ? target.data.shortcode : target.data.postId,
      payload.data.productId,
    ],
  );
  const row = rows[0];
  if (!row) return facts;
  if (!byShortcode || row.linked) facts['social.post_unlinked'] = !row.linked;
  if (row.live !== null) facts['social.product_live'] = row.live;
  return facts;
}

export async function socialUnlinkFacts(
  db: Queryable,
  proposal: StoredProposal,
  _deps: FactsDeps,
): Promise<Record<string, FactValue>> {
  const facts: Record<string, FactValue> = {};
  const payload = SocialUnlinkPayload.safeParse(proposal.payload);
  if (!payload.success) return facts;
  const { rows } = await db.query<{ active: boolean }>(
    `SELECT unlinked_at IS NULL AS active FROM social_post_links WHERE id = $1`,
    [payload.data.linkId],
  );
  const row = rows[0];
  if (!row) return facts;
  facts['social.link_active'] = row.active;
  return facts;
}
