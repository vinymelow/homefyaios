/**
 * Os fatos de `social.comment_reply` (M15; ADR-073; POL-SOCIAL-001): a resposta privada a quem comentou "I want". O motor os pede quando a proposta
 * chega e o executor de novo no instante do envio (INV-002). Regra de ouro (INV-011): fato que não se prova fica AUSENTE, e a resposta espera.
 */
import { join } from 'node:path';
import { CommentReplyPayload, CommentReplyTarget } from '@homefy/contracts/proposals';
import type { Queryable } from '@homefy/db';
import type { FactValue } from '@homefy/policy';
import { knowledgePath } from '../lib/resources';
import { loadSocialConfig } from '../social/config';
import {
  liveProduct,
  loadComment,
  repliesLast24h,
  resolveProduct,
  withinWindow,
} from '../social/resolve';
import type { FactsDeps, StoredProposal } from './facts';

export async function socialReplyFacts(
  db: Queryable,
  proposal: StoredProposal,
  deps: FactsDeps,
): Promise<Record<string, FactValue>> {
  const facts: Record<string, FactValue> = {};
  const target = CommentReplyTarget.safeParse(proposal.target);
  const payload = CommentReplyPayload.safeParse(proposal.payload);
  if (!target.success || !payload.success) return facts;
  const comment = await loadComment(db, target.data.commentId);
  if (!comment) return facts;
  const config = loadSocialConfig(
    deps.root === undefined
      ? knowledgePath('ops', 'social.yaml')
      : join(deps.root, 'ops', 'social.yaml'),
  );

  const replied = await db.query(`SELECT 1 FROM social_comment_replies WHERE comment_id = $1`, [
    comment.id,
  ]);
  facts['social_reply.pending'] = replied.rowCount === 0;
  facts['social_reply.within_window'] = withinWindow(
    comment.commentedAt,
    deps.now,
    config.reply_window_hours,
  );
  const resolved = await resolveProduct(db, comment);
  facts['social_reply.product_live'] =
    resolved !== null &&
    resolved.productId === payload.data.productId &&
    (await liveProduct(db, resolved.productId)) !== null;
  facts['social_reply.under_daily_cap'] =
    (await repliesLast24h(db, deps.now)) < config.max_replies_per_day;
  return facts;
}
