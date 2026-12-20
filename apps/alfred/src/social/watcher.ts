/**
 * O vigia social (M15; ADR-073 ponto 4), no `alfred-scheduler` (`scheduler_rw`). Sem modelo e sem credencial: só abre a proposta
 * `social.comment_reply` quando TUDO já se prova (o comentário ainda sem resposta, no prazo, com produto ligado e ativo, abaixo do teto do dia).
 * Assim a política libera sozinha (POL-SOCIAL-001) e nenhum cartão chega ao dono por comentário. Quem envia é o executor X3 (INV-001).
 *
 *  - `social.comment.received`: um comentário que casou com a palavra. Sem produto ligado, nada acontece: o post aparece no Jarvis como
 *    "sem produto" e, quando o dono liga, o evento abaixo responde o atrasado.
 *  - `social.post.linked`: o dono ligou (ou trocou) o produto de um post. Os comentários do post ainda no prazo e sem resposta ganham proposta.
 *
 * Uma proposta aberta por comentário: se já existe uma viva (esperando, liberada, executando ou executada), nada se repete.
 */
import { uuidv7 } from '@homefy/core';
import { PROPOSAL_CONTRACTS, parseProposalParts } from '@homefy/contracts/proposals';
import { SocialPlatform } from '@homefy/contracts/social';
import type { Pool, Queryable } from '@homefy/db';
import { withTransaction } from '@homefy/db';
import { loadEvent, type EventJob, type StoredEvent } from '../ledger/event-job';
import { noopLogger, type Logger } from '../lib/logger';
import type { JobQueue } from '../lib/queue';
import { defineWorker } from '../lib/worker';
import { insertSystemProposal } from '../orchestrator/proposal-store';
import { loadSocialConfig, type SocialConfig } from './config';
import { SOCIAL_QUEUES } from './queues';
import {
  liveProduct,
  loadComment,
  repliesLast24h,
  resolveProduct,
  withinWindow,
  type CommentRow,
} from './resolve';

const ACTION = 'social.comment_reply' as const;
/** Quantos comentários atrasados uma ligação responde de uma vez (o resto espera o próximo evento; o teto do dia vale igual). */
const BACKLOG_BATCH = 500;
const LIVE_STATUSES = [
  'pending_policy',
  'allowed',
  'awaiting_approval',
  'approved',
  'executing',
  'executed',
];

export interface SocialWatcherDeps {
  pool: Pool;
  /** `knowledge/ops/social.yaml`. Padrão: o arquivo, lido a cada evento (o dono muda o teto sem reiniciar). */
  config?: () => SocialConfig;
  clock?: () => Date;
  logger?: Logger;
  /**
   * ADR-074: "I want" num post que ainda não tem produto e que a lista não conhece (acabou de sair pelo ClickUp) pede uma leitura dos posts, para
   * ele aparecer no Jarvis. Sem leitor de posts ligado, nada.
   */
  requestPostsSync?: (post: { platform: string; postId: string }) => Promise<void>;
}

export type ProposeOutcome =
  | 'proposed'
  | 'already_replied'
  | 'already_proposed'
  | 'out_of_window'
  | 'no_product'
  | 'product_not_live'
  | 'daily_cap';

/** Decide e, se tudo se prova, abre a proposta. Roda dentro da transação do chamador. */
export async function proposeReply(
  tx: Queryable,
  comment: CommentRow,
  ctx: { config: SocialConfig; now: Date; event: StoredEvent },
): Promise<ProposeOutcome> {
  const replied = await tx.query(`SELECT 1 FROM social_comment_replies WHERE comment_id = $1`, [
    comment.id,
  ]);
  if ((replied.rowCount ?? 0) > 0) return 'already_replied';
  const open = await tx.query(
    `SELECT 1 FROM proposals
      WHERE action_type = $1 AND target->>'commentId' = $2 AND status::text = ANY($3::text[])`,
    [ACTION, comment.id, LIVE_STATUSES],
  );
  if ((open.rowCount ?? 0) > 0) return 'already_proposed';
  if (!withinWindow(comment.commentedAt, ctx.now, ctx.config.reply_window_hours))
    return 'out_of_window';
  const resolved = await resolveProduct(tx, comment);
  if (resolved === null) return 'no_product';
  const product = await liveProduct(tx, resolved.productId);
  if (product === null) return 'product_not_live';
  if ((await repliesLast24h(tx, ctx.now)) >= ctx.config.max_replies_per_day) return 'daily_cap';

  const parts = parseProposalParts(ACTION, {
    target: { type: 'social_comment', commentId: comment.id },
    payload: {
      platform: comment.platform,
      postId: comment.postId,
      productId: product.id,
      source: resolved.source,
    },
  });
  // A proposta vale até o fim do prazo da resposta privada (no máximo 24 h): depois, a Meta recusaria.
  const remainingSeconds = Math.floor(
    (comment.commentedAt.getTime() +
      ctx.config.reply_window_hours * 3_600_000 -
      ctx.now.getTime()) /
      1_000,
  );
  const platformName = comment.platform === 'instagram' ? 'Instagram' : 'Facebook';
  await insertSystemProposal(tx, {
    id: uuidv7(),
    runId: null,
    actionType: ACTION,
    target: parts.target,
    payload: parts.payload,
    rationale: `Alguém comentou a palavra num post do ${platformName}. Mandar no direct o link de "${product.title.slice(0, 120)}" (${resolved.source === 'ad' ? 'produto do anúncio' : 'produto ligado ao post'}). Uma resposta por comentário; não gasta dinheiro.`,
    risk: PROPOSAL_CONTRACTS[ACTION].risk,
    moneyAtRiskCents: 0,
    ttlSeconds: Math.max(60, Math.min(remainingSeconds, 86_400)),
    correlationId: ctx.event.correlation_id,
    causationId: ctx.event.id,
  });
  return 'proposed';
}

/** Trata UM evento. Devolve quantas propostas abriu. */
export async function handleSocialEvent(
  deps: SocialWatcherDeps,
  event: StoredEvent,
): Promise<number> {
  const config = (deps.config ?? (() => loadSocialConfig()))();
  const now = (deps.clock ?? (() => new Date()))();
  const log = deps.logger ?? noopLogger;

  if (event.type === 'social.comment.received') {
    const commentId = (event.payload as { commentId?: unknown }).commentId;
    if (typeof commentId !== 'string') return 0;
    const result = await withTransaction(deps.pool, async (tx) => {
      const comment = await loadComment(tx, commentId);
      if (!comment) return null;
      const outcome = await proposeReply(tx, comment, { config, now, event });
      log.info({ commentId, outcome }, 'comentário com a palavra: vigia social');
      return { comment, outcome };
    });
    if (result === null) return 0;
    if (result.outcome === 'no_product' && deps.requestPostsSync !== undefined) {
      await deps.requestPostsSync({
        platform: result.comment.platform,
        postId: result.comment.postId,
      });
    }
    return result.outcome === 'proposed' ? 1 : 0;
  }

  if (event.type === 'social.post.linked') {
    const payload = event.payload as { platform?: unknown; postId?: unknown };
    const platform = SocialPlatform.safeParse(payload.platform);
    if (!platform.success || typeof payload.postId !== 'string') return 0;
    const postId = payload.postId;
    return withTransaction(deps.pool, async (tx) => {
      const since = new Date(now.getTime() - config.reply_window_hours * 3_600_000);
      const { rows } = await tx.query<{ id: string }>(
        `SELECT c.id FROM social_comments c
          WHERE c.platform = $1 AND c.post_id = $2 AND c.commented_at > $3
            AND NOT EXISTS (SELECT 1 FROM social_comment_replies r WHERE r.comment_id = c.id)
          ORDER BY c.commented_at
          LIMIT $4`,
        [platform.data, postId, since, BACKLOG_BATCH],
      );
      let proposed = 0;
      for (const row of rows) {
        const comment = await loadComment(tx, row.id);
        if (!comment) continue;
        const outcome = await proposeReply(tx, comment, { config, now, event });
        if (outcome === 'proposed') proposed += 1;
        // O teto do dia ou o produto fora do ar valem para todos: para aqui.
        if (outcome === 'daily_cap' || outcome === 'product_not_live' || outcome === 'no_product')
          break;
      }
      log.info(
        { platform: platform.data, pending: rows.length, proposed },
        'post ligado: comentários atrasados respondidos',
      );
      return proposed;
    });
  }
  return 0;
}

export async function registerSocialWatcher(
  deps: SocialWatcherDeps & { jobs: JobQueue; pollingIntervalSeconds?: number },
): Promise<void> {
  const log = deps.logger ?? noopLogger;
  await defineWorker<EventJob>({
    name: 'social-comment',
    queue: SOCIAL_QUEUES.comment,
    jobs: deps.jobs,
    db: deps.pool,
    logger: log,
    ...(deps.pollingIntervalSeconds === undefined
      ? {}
      : { pollingIntervalSeconds: deps.pollingIntervalSeconds }),
    handler: async (job) => {
      await handleSocialEvent(
        { ...deps, logger: log },
        await loadEvent(deps.pool, job.data.eventId),
      );
    },
  });
}
