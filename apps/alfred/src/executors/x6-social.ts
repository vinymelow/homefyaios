/**
 * O X6: o comentário que vira DM (M15; ADR-073 pontos 2, 4 e 5; T-1607). Mora só no `alfred-executor`, o único processo com o token da Página
 * que envia (INV-001). Faz duas coisas:
 *
 *  1. PROPOSTAS (`executor.run`): `social.link_post` grava a ligação post → produto e `social.unlink_post` a encerra. Laço comum (store.ts): a
 *     proposta vira `executing` e a ação `started` antes do efeito; a política roda DE NOVO com os fatos de agora (INV-002); a gravação, o
 *     evento e a conclusão saem numa transação só. Nada é apagado: desligar só marca o fim (INV-006).
 *
 *  2. DMs (`executor.x6`, um job por comentário com a palavra): numa transação travada, as guardas de AGORA (post ligado, janela da Meta, teto do
 *     dia, credencial) e a linha de `social_messages`, `sending` ou já `skipped` com o motivo. A linha é UMA por comentário, para sempre: o job
 *     repetido, a varredura e a Meta reentregando nunca mandam duas DMs. Só então a Meta é chamada; o resultado vira `sent` (com o
 *     `rollbackRef` que diz que DM não se apaga) ou `skipped`. Uma falha da Meta NÃO é tentada de novo (INV-011: na dúvida, não envia). A resposta
 *     pública, se ligada em `social.yaml`, vem depois da DM e é a única coisa que se desfaz (apagar a resposta).
 *
 * O texto do comentário não existe aqui (nem foi guardado, INV-004): a DM é o molde de `social.yaml` com o link que o dono aprovou no cartão.
 */
import {
  SocialLinkPayload,
  SocialPostIdTarget,
  SocialPostTarget,
  SocialUnlinkPayload,
} from '@homefy/contracts/proposals';
import type { SocialPlatform, SocialSkipReason } from '@homefy/contracts/social';
import { uuidv7 } from '@homefy/core';
import {
  getKillswitch,
  parseDbError,
  withTransaction,
  type Pool,
  type PoolClient,
} from '@homefy/db';
import { evaluate, judgeExecution, type PolicyConfig, type ReleasedBy } from '@homefy/policy';
import type { MetaSocialMediaLookup } from '../connectors/meta-social/media';
import { MetaSocialWriteError, type MetaSocialWriter } from '../connectors/meta-social/writer';
import { emit } from '../ledger/emit';
import { noopLogger, type Logger } from '../lib/logger';
import type { JobQueue } from '../lib/queue';
import { loadSnapshot, type StoredProposal } from '../policy/facts';
import { requestDecision } from '../policy/stored';
import { dmsToday } from '../social/cap';
import { dmTextOf, type SocialConfig } from '../social/config';
import { X6_QUEUE, x6SingletonKey, type X6CommentJob } from '../social/queues';
import {
  correlationOf,
  findActionByProposal,
  findWork,
  finishFailed,
  finishSucceeded,
  loadProposal,
  startAction,
  wasApproved,
  X6_IDENTITY,
  type Cause,
} from './store';

export const ACTION_SOCIAL_LINK = 'social.link_post';
export const ACTION_SOCIAL_UNLINK = 'social.unlink_post';
export const X6_ACTIONS: readonly string[] = [ACTION_SOCIAL_LINK, ACTION_SOCIAL_UNLINK];

/** O que diz que uma DM não se desfaz (ADR-073 ponto 4; G-77). */
export const DM_ROLLBACK_REF = '{"kind":"none","reason":"dm_irreversivel"}';
/** Uma linha `sending` mais velha que isto é de um envio que caiu no meio: não se sabe se a DM saiu, então NÃO se envia de novo. */
const STALE_SENDING_SECONDS = 300;

export interface X6ExecutorOptions {
  /** Pool do `executor_rw`. */
  pool: Pool;
  /** `null`: sem o token da Página (ou modo real ainda travado): toda DM é pulada com `credential_missing` (INV-011). */
  writer: MetaSocialWriter | null;
  /**
   * Acha o id de um Reel colado só pelo link (G-243). `null` nas mesmas condições do escritor (sem token, sem a conta do Instagram, ou modo
   * real travado): o cartão de um Reel sem id falha pedindo o id, e nada é ligado (INV-011).
   */
  lookup?: MetaSocialMediaLookup | null;
  /** As regras que decidem (a reavaliação na execução, INV-002). */
  policy: PolicyConfig;
  social: SocialConfig;
  /** O fuso do dono: o "hoje" do teto diário. */
  ownerTimeZone: string;
  staleSeconds?: number;
  clock?: () => Date;
  logger?: Logger;
}

export type X6ProposalOutcome =
  { outcome: 'ignored'; reason: string } | { outcome: 'succeeded' | 'failed'; actionId: string };

export type X6CommentOutcome =
  | { outcome: 'ignored' | 'in_flight' | 'already_handled' | 'frozen' }
  | { outcome: 'sent'; messageId: string; replyId: string | null }
  | { outcome: 'skipped'; messageId: string; reason: SocialSkipReason };

/** Os códigos com que o banco recusa começar a ação (INV-002): nada disso é falha do trabalho, e nenhuma ação nasceu. */
const IGNORED_BY_TAG: Record<string, string> = {
  PROPOSAL_NOT_RELEASED: 'not_released',
  PROPOSAL_WITHOUT_ALLOW: 'not_released',
  PROPOSAL_WITHOUT_APPROVAL: 'not_released',
  PROPOSAL_EXPIRED: 'expired',
  PROPOSAL_DENIED: 'denied',
  KILLSWITCH_FROZEN: 'frozen',
};

const skipReasonOf = (error: unknown): SocialSkipReason =>
  error instanceof MetaSocialWriteError &&
  (error.reason === 'rejected' || error.reason === 'unauthorized')
    ? 'meta_rejected'
    : 'meta_unexpected';

export class X6Executor {
  readonly #pool: Pool;
  readonly #writer: MetaSocialWriter | null;
  readonly #lookup: MetaSocialMediaLookup | null;
  readonly #policy: PolicyConfig;
  readonly #social: SocialConfig;
  readonly #tz: string;
  readonly #staleSeconds: number;
  readonly #clock: () => Date;
  readonly #log: Logger;

  constructor(options: X6ExecutorOptions) {
    this.#pool = options.pool;
    this.#writer = options.writer;
    this.#lookup = options.lookup ?? null;
    this.#policy = options.policy;
    this.#social = options.social;
    this.#tz = options.ownerTimeZone;
    this.#staleSeconds = options.staleSeconds ?? 300;
    this.#clock = options.clock ?? (() => new Date());
    this.#log = options.logger ?? noopLogger;
  }

  handles(actionType: string): boolean {
    return X6_ACTIONS.includes(actionType);
  }

  /** As propostas liberadas sem ação e as ações paradas (a varredura do executor as reenfileira em `executor.run`). */
  pending(limit: number): Promise<string[]> {
    return findWork(this.#pool, {
      actionTypes: X6_ACTIONS,
      staleSeconds: this.#staleSeconds,
      limit,
    });
  }

  // --- 1. Ligar e desligar (propostas) --------------------------------------------------------------------------------------------------

  async run(proposalId: string, eventId: string | null): Promise<X6ProposalOutcome> {
    const proposal = await loadProposal(this.#pool, proposalId);
    if (!proposal || !this.handles(proposal.actionType))
      return { outcome: 'ignored', reason: 'not_x6' };
    const existing = await findActionByProposal(this.#pool, proposalId);
    if (existing && existing.status !== 'started')
      return { outcome: 'ignored', reason: `already_${existing.status}` };

    const cause: Cause = {
      correlationId: await correlationOf(this.#pool, proposal),
      causationId: eventId,
    };
    let actionId: string;
    let releasedBy: ReleasedBy;
    if (existing) {
      // Retomada: o efeito é só a gravação final (na transação da conclusão), então refazer é seguro.
      actionId = existing.id;
      releasedBy = (await wasApproved(this.#pool, proposalId)) ? 'approved' : 'allowed';
    } else {
      if (proposal.status !== 'allowed' && proposal.status !== 'approved') {
        return { outcome: 'ignored', reason: 'not_released' };
      }
      releasedBy = proposal.status === 'approved' ? 'approved' : 'allowed';
      try {
        actionId = await startAction(this.#pool, {
          proposal,
          cause,
          identity: X6_IDENTITY,
          request: {
            actionType: proposal.actionType,
            releasedBy,
            target: proposal.target,
            payload: proposal.payload,
          },
        });
      } catch (error) {
        const reason = IGNORED_BY_TAG[parseDbError(error).tag ?? ''];
        if (reason) return { outcome: 'ignored', reason };
        throw error;
      }
    }

    const refusal = await this.#reevaluate(proposal, releasedBy);
    if (refusal !== null) {
      await finishFailed(this.#pool, {
        actionId,
        proposalId,
        cause,
        identity: X6_IDENTITY,
        message: refusal,
        response: { failureCode: 'policy_changed' },
      });
      return { outcome: 'failed', actionId };
    }

    if (proposal.actionType === ACTION_SOCIAL_LINK) {
      const parsedTarget = SocialPostTarget.parse(proposal.target);
      const payload = SocialLinkPayload.parse(proposal.payload);
      // Reel colado só pelo link (G-243): o id sai da lista de publicações da conta. Só leitura; a gravação é a mesma de sempre.
      let postId: string;
      if ('shortcode' in parsedTarget) {
        const found = await this.#resolveShortcode(parsedTarget.shortcode);
        if (!found.ok) {
          await finishFailed(this.#pool, {
            actionId,
            proposalId,
            cause,
            identity: X6_IDENTITY,
            message: found.message,
            response: { failureCode: found.code },
          });
          return { outcome: 'failed', actionId };
        }
        postId = found.postId;
        const taken = await this.#pool.query(
          `SELECT 1 FROM social_post_links WHERE platform = $1 AND post_id = $2 AND unlinked_at IS NULL`,
          [parsedTarget.platform, postId],
        );
        if (taken.rowCount) {
          await finishFailed(this.#pool, {
            actionId,
            proposalId,
            cause,
            identity: X6_IDENTITY,
            message: `O Reel ${parsedTarget.shortcode} (post ${postId}) já está ligado a um produto. Nada foi gravado.`,
            response: { failureCode: 'already_linked', postId },
          });
          return { outcome: 'failed', actionId };
        }
      } else {
        postId = parsedTarget.postId;
      }
      const target = { platform: parsedTarget.platform, postId };
      const linkId = uuidv7();
      const rollback = { kind: 'social.unlink_post', linkId };
      await finishSucceeded(this.#pool, {
        actionId,
        proposalId,
        cause,
        identity: X6_IDENTITY,
        response: { linkId, platform: target.platform, postId: target.postId },
        rollback,
        externalRef: `social_link:${linkId}`,
        inside: async (tx) => {
          await tx.query(
            `INSERT INTO social_post_links (id, platform, post_id, product_id, link, proposal_id)
             VALUES ($1, $2, $3, $4, $5, $6)`,
            [linkId, target.platform, target.postId, payload.productId, payload.link, proposalId],
          );
          await emit(tx, {
            type: 'social.post.linked',
            subject: { type: 'social_post', id: `${target.platform}:${target.postId}` },
            actor: X6_IDENTITY.actor,
            payload: {
              linkId,
              proposalId,
              platform: target.platform,
              postId: target.postId,
              productId: payload.productId,
            },
            correlationId: cause.correlationId,
            causationId: cause.causationId,
            idempotencyKey: `social.post.linked:${actionId}`,
          });
        },
      });
      this.#log.info({ proposalId, platform: target.platform }, 'post ligado ao produto (X6)');
      return { outcome: 'succeeded', actionId };
    }

    // Desligar sempre nasce de uma ligação gravada: o alvo tem o id (contrato `SocialPostIdTarget`).
    const target = SocialPostIdTarget.parse(proposal.target);
    const { linkId } = SocialUnlinkPayload.parse(proposal.payload);
    await finishSucceeded(this.#pool, {
      actionId,
      proposalId,
      cause,
      identity: X6_IDENTITY,
      response: { linkId, unlinked: true },
      // Religar é um cartão novo do dono (POL-SOCIAL-001), nunca automático.
      rollback: { kind: 'none', reason: 'religar_por_cartao', linkId },
      externalRef: `social_unlink:${linkId}`,
      inside: async (tx) => {
        const done = await tx.query(
          `UPDATE social_post_links SET unlinked_at = now(), unlink_proposal_id = $2
            WHERE id = $1 AND unlinked_at IS NULL`,
          [linkId, proposalId],
        );
        if (done.rowCount !== 1) throw new Error('a ligação já foi encerrada por outro caminho');
        await emit(tx, {
          type: 'social.post.unlinked',
          subject: { type: 'social_post', id: `${target.platform}:${target.postId}` },
          actor: X6_IDENTITY.actor,
          payload: { linkId, proposalId, platform: target.platform, postId: target.postId },
          correlationId: cause.correlationId,
          causationId: cause.causationId,
          idempotencyKey: `social.post.unlinked:${actionId}`,
        });
      },
    });
    this.#log.info({ proposalId, platform: target.platform }, 'post desligado (X6)');
    return { outcome: 'succeeded', actionId };
  }

  /** INV-002: a política de agora contra a do pedido. Devolve a frase da recusa, ou `null` se continua valendo. */
  /** O id do Reel pelo código do link (G-243). A frase é para o dono; o código é estável (Ledger e testes). */
  async #resolveShortcode(
    shortcode: string,
  ): Promise<
    | { ok: true; postId: string }
    | {
        ok: false;
        code: 'credential_missing' | 'post_not_found' | SocialSkipReason;
        message: string;
      }
  > {
    if (this.#lookup === null) {
      return {
        ok: false,
        code: 'credential_missing',
        message:
          'Para achar o id do Reel pelo link, o Alfred precisa do token da Página e do ID da conta do Instagram no Conexões. ' +
          'Abra o cartão de novo colando o id do post. Nada foi gravado.',
      };
    }
    try {
      const postId = await this.#lookup.findByShortcode(shortcode, this.#social.resolve_scan_limit);
      if (postId !== null) return { ok: true, postId };
      return {
        ok: false,
        code: 'post_not_found',
        message:
          `Não achei o Reel ${shortcode} nas ${this.#social.resolve_scan_limit} publicações mais recentes da conta. ` +
          'Confira o link (é desta conta?) ou cole o id do post. Nada foi gravado.',
      };
    } catch (error) {
      const code = skipReasonOf(error);
      this.#log.warn({ code }, 'falha ao achar o id do Reel na Meta (X6)');
      return {
        ok: false,
        code,
        message:
          code === 'meta_rejected'
            ? 'A Meta recusou a leitura das publicações da conta (permissão ou token). Nada foi gravado.'
            : 'A Meta respondeu fora do esperado ao listar as publicações da conta. Nada foi gravado.',
      };
    }
  }

  async #reevaluate(proposal: StoredProposal, releasedBy: ReleasedBy): Promise<string | null> {
    const snapshot = await loadSnapshot(this.#pool, proposal, {
      now: this.#clock(),
      ownerTimeZone: this.#tz,
    });
    const fresh = evaluate(
      {
        actionType: proposal.actionType,
        risk: proposal.risk,
        moneyAtRiskCents: proposal.moneyAtRiskCents,
      },
      snapshot,
      this.#policy,
    );
    const atRequest = await requestDecision(this.#pool, proposal.id);
    if (releasedBy === 'approved' && !atRequest) {
      return 'A proposta foi aprovada, mas a decisão do pedido não está registrada; por segurança, nada foi gravado.';
    }
    const judgement = judgeExecution(releasedBy, atRequest ?? fresh, fresh);
    return judgement.valid ? null : `${judgement.reason} Nada foi gravado.`;
  }

  // --- 2. A DM de um comentário ---------------------------------------------------------------------------------------------------------

  async handleComment(job: X6CommentJob): Promise<X6CommentOutcome> {
    // Imediatamente antes de enviar, o kill switch de agora (o worker já adia a partir do nível 2; isto cobre a corrida).
    if ((await getKillswitch(this.#pool)).level >= 2) return { outcome: 'frozen' };

    const decided = await withTransaction(this.#pool, (tx) => this.#claim(tx, job));
    if (decided.kind !== 'send') return decided.outcome;

    const { messageId, linkId, link } = decided;
    const writer = this.#writer as MetaSocialWriter; // `credential_missing` já foi decidido no #claim
    let dmRef: string;
    try {
      dmRef = await writer.sendPrivateReply({
        platform: job.platform,
        commentId: job.commentId,
        text: dmTextOf(this.#social, link),
      });
    } catch (error) {
      const reason = skipReasonOf(error);
      await withTransaction(this.#pool, (tx) =>
        this.#skip(tx, { messageId, job, linkId, reason, update: true }),
      );
      this.#log.warn(
        { reason, err: error instanceof Error ? error.name : 'erro' },
        'a Meta não aceitou a DM: pulada, sem nova tentativa',
      );
      return { outcome: 'skipped', messageId, reason };
    }

    await withTransaction(this.#pool, async (tx) => {
      await tx.query(
        `UPDATE social_messages SET status = 'sent', mode = $2, dm_ref = $3, rollback_ref = $4, updated_at = now()
          WHERE id = $1 AND status = 'sending'`,
        [messageId, writer.mode, dmRef.slice(0, 200), DM_ROLLBACK_REF],
      );
      await emit(tx, {
        type: 'social.dm.sent',
        subject: { type: 'social_comment', id: x6SingletonKey(job) },
        actor: X6_IDENTITY.actor,
        payload: {
          messageId,
          commentId: job.commentId,
          linkId,
          mode: writer.mode,
          rollbackRef: DM_ROLLBACK_REF,
        },
        idempotencyKey: `social.dm.sent:${messageId}`,
      });
    });
    this.#log.info({ platform: job.platform, mode: writer.mode }, 'DM com o link enviada (X6)');

    const replyId = await this.#publicReply(job, messageId, writer);
    return { outcome: 'sent', messageId, replyId };
  }

  /** A resposta pública ("enviado, veja a DM"): depois da DM, e só ela. Falhar aqui não desfaz a DM; fica no log. */
  async #publicReply(
    job: X6CommentJob,
    messageId: string,
    writer: MetaSocialWriter,
  ): Promise<string | null> {
    const reply = this.#social.public_reply;
    if (!reply.enabled) return null;
    let replyId: string;
    try {
      replyId = await writer.postPublicReply({
        platform: job.platform,
        commentId: job.commentId,
        text: reply.text,
      });
    } catch (error) {
      this.#log.warn(
        { err: error instanceof Error ? error.name : 'erro' },
        'a resposta pública não saiu (a DM já tinha saído)',
      );
      return null;
    }
    const rollbackRef = JSON.stringify({ kind: 'social.delete_reply', replyId });
    await withTransaction(this.#pool, async (tx) => {
      await tx.query(
        `UPDATE social_messages SET reply_id = $2, updated_at = now() WHERE id = $1 AND reply_id IS NULL`,
        [messageId, replyId.slice(0, 81)],
      );
      await emit(tx, {
        type: 'social.reply.posted',
        subject: { type: 'social_comment', id: x6SingletonKey(job) },
        actor: X6_IDENTITY.actor,
        payload: {
          messageId,
          commentId: job.commentId,
          replyId,
          mode: writer.mode,
          rollbackRef,
        },
        idempotencyKey: `social.reply.posted:${messageId}`,
      });
    });
    return replyId;
  }

  /**
   * Numa transação travada (o teto do dia é contado sem corrida): a linha do comentário nasce `sending` (vai enviar) ou já `skipped` (com o
   * motivo e o evento). Se a linha já existe, este job não faz nada: uma DM por comentário, para sempre.
   */
  async #claim(
    tx: PoolClient,
    job: X6CommentJob,
  ): Promise<
    | { kind: 'done'; outcome: X6CommentOutcome }
    | { kind: 'send'; messageId: string; linkId: string; link: string }
  > {
    await tx.query(`SELECT pg_advisory_xact_lock(hashtextextended('x6:dm', 0))`);
    const found = await tx.query<{ post_id: string; matched: boolean; age_days: number }>(
      `SELECT post_id, matched, (extract(epoch FROM (now() - commented_at)) / 86400)::float8 AS age_days
         FROM social_comments WHERE platform = $1 AND comment_id = $2`,
      [job.platform, job.commentId],
    );
    const comment = found.rows[0];
    if (!comment?.matched) return { kind: 'done', outcome: { outcome: 'ignored' } };

    const prior = await tx.query<{
      id: string;
      status: string;
      link_id: string | null;
      stale: boolean;
    }>(
      `SELECT id, status, link_id, updated_at < now() - make_interval(secs => $3) AS stale
         FROM social_messages WHERE platform = $1 AND comment_id = $2`,
      [job.platform, job.commentId, STALE_SENDING_SECONDS],
    );
    const row = prior.rows[0];
    if (row) {
      if (row.status !== 'sending')
        return { kind: 'done', outcome: { outcome: 'already_handled' } };
      if (!row.stale) return { kind: 'done', outcome: { outcome: 'in_flight' } };
      // Um envio caiu no meio: não se sabe se a DM saiu. Na dúvida, não envia de novo (INV-011).
      await this.#skip(tx, {
        messageId: row.id,
        job,
        linkId: row.link_id,
        reason: 'meta_unexpected',
        update: true,
      });
      return {
        kind: 'done',
        outcome: { outcome: 'skipped', messageId: row.id, reason: 'meta_unexpected' },
      };
    }

    const links = await tx.query<{ id: string; link: string }>(
      `SELECT id, link FROM social_post_links WHERE platform = $1 AND post_id = $2 AND unlinked_at IS NULL`,
      [job.platform, comment.post_id],
    );
    const active = links.rows[0] ?? null;
    const reason: SocialSkipReason | null =
      active === null
        ? 'no_link'
        : comment.age_days > this.#social.window_days
          ? 'too_old'
          : (await dmsToday(tx, this.#tz)) >= this.#social.daily_dm_cap
            ? 'daily_cap'
            : this.#writer === null
              ? 'credential_missing'
              : null;

    const messageId = uuidv7();
    if (reason !== null) {
      await this.#skip(tx, {
        messageId,
        job,
        linkId: active?.id ?? null,
        reason,
        update: false,
      });
      return { kind: 'done', outcome: { outcome: 'skipped', messageId, reason } };
    }
    const link = active as { id: string; link: string };
    await tx.query(
      `INSERT INTO social_messages (id, platform, comment_id, link_id, status)
       VALUES ($1, $2, $3, $4, 'sending')`,
      [messageId, job.platform, job.commentId, link.id],
    );
    return { kind: 'send', messageId, linkId: link.id, link: link.link };
  }

  async #skip(
    tx: PoolClient,
    input: {
      messageId: string;
      job: X6CommentJob;
      linkId: string | null;
      reason: SocialSkipReason;
      update: boolean;
    },
  ): Promise<void> {
    if (input.update) {
      await tx.query(
        `UPDATE social_messages SET status = 'skipped', skip_reason = $2, updated_at = now()
          WHERE id = $1 AND status = 'sending'`,
        [input.messageId, input.reason],
      );
    } else {
      await tx.query(
        `INSERT INTO social_messages (id, platform, comment_id, link_id, status, skip_reason)
         VALUES ($1, $2, $3, $4, 'skipped', $5)`,
        [input.messageId, input.job.platform, input.job.commentId, input.linkId, input.reason],
      );
    }
    await emit(tx, {
      type: 'social.dm.skipped',
      subject: { type: 'social_comment', id: x6SingletonKey(input.job) },
      actor: X6_IDENTITY.actor,
      payload: {
        messageId: input.messageId,
        commentId: input.job.commentId,
        linkId: input.linkId,
        reason: input.reason,
      },
      idempotencyKey: `social.dm.skipped:${input.messageId}`,
    });
  }

  /**
   * A varredura das DMs: comentários com a palavra, dentro da janela, ainda sem linha (o aviso do webhook se perdeu, ou o X6 estava parado)
   * e linhas `sending` paradas (o envio caiu no meio). Enfileira em `executor.x6`; quem decide é o job.
   */
  async sweepComments(jobs: JobQueue, limit = 50): Promise<number> {
    const { rows } = await this.#pool.query<{ platform: SocialPlatform; comment_id: string }>(
      `(SELECT c.platform, c.comment_id FROM social_comments c
         WHERE c.matched AND c.commented_at > now() - make_interval(days => $1)
           AND NOT EXISTS (SELECT 1 FROM social_messages m WHERE m.platform = c.platform AND m.comment_id = c.comment_id)
         ORDER BY c.received_at LIMIT $2)
       UNION ALL
       (SELECT platform, comment_id FROM social_messages
         WHERE status = 'sending' AND updated_at < now() - make_interval(secs => $3) LIMIT $2)`,
      [this.#social.window_days, limit, STALE_SENDING_SECONDS],
    );
    for (const row of rows) {
      const job: X6CommentJob = { platform: row.platform, commentId: row.comment_id };
      await jobs.send(X6_QUEUE, job, { singletonKey: x6SingletonKey(job) });
    }
    return rows.length;
  }
}
