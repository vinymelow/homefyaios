/**
 * O executor da resposta a dúvida pré-venda (M12; ADR-055 §6; T-1211): cumpre `retention.send_reply`. SEMPRE em modo FALSO (CONNECTORS_MODE=fake),
 * NUNCA a resposta de verdade — não há conector real, e em modo real o executor nem é ligado (a proposta espera). Segue o laço comum dos executores
 * (store.ts): só roda depois da APROVAÇÃO do dono (`wasApproved`), grava o `rollback_ref` (INV-003), registra o envio em `retention_reply_sends` e
 * emite `retention.reply.sent` na mesma transação da conclusão. Idempotente: uma ação já concluída não envia de novo.
 */
import { uuidv7 } from '@homefy/core';
import { SendReplyTarget } from '@homefy/contracts/proposals';
import type { Pool } from '@homefy/db';
import { emit } from '../ledger/emit';
import { noopLogger, type Logger } from '../lib/logger';
import {
  correlationOf,
  findActionByProposal,
  finishSucceeded,
  loadProposal,
  recordRollback,
  startAction,
  wasApproved,
  X3_IDENTITY,
} from './store';

export const ACTION_SEND_REPLY = 'retention.send_reply';
export const RETENTION_ACTIONS: readonly string[] = [ACTION_SEND_REPLY];

export interface RetentionReplyExecutorOptions {
  /** Pool do `executor_rw`. */
  pool: Pool;
  logger?: Logger;
}

export class RetentionReplyExecutor {
  readonly #pool: Pool;
  readonly #log: Logger;

  constructor(options: RetentionReplyExecutorOptions) {
    this.#pool = options.pool;
    this.#log = options.logger ?? noopLogger;
  }

  handles(actionType: string): boolean {
    return actionType === ACTION_SEND_REPLY;
  }

  async run(proposalId: string, eventId: string | null): Promise<{ outcome: string }> {
    const proposal = await loadProposal(this.#pool, proposalId);
    if (!proposal || proposal.actionType !== ACTION_SEND_REPLY) return { outcome: 'ignored' };
    const existing = await findActionByProposal(this.#pool, proposalId);
    if (existing?.status === 'succeeded') return { outcome: 'already_sent' };
    // Nada sai sem a aprovação do dono (INV-011; a fila só acorda em `approval.decided approve`, mas conferimos de novo).
    if (!(await wasApproved(this.#pool, proposalId))) return { outcome: 'not_approved' };

    const target = SendReplyTarget.parse(proposal.target);
    const cause = {
      correlationId: await correlationOf(this.#pool, proposal),
      causationId: eventId,
    };
    const actionId =
      existing?.id ??
      (await startAction(this.#pool, {
        proposal,
        request: { replyId: target.replyId, signalId: target.signalId },
        cause,
        identity: X3_IDENTITY,
      }));
    const rollbackRef = `fake:helpdesk:reply:${target.replyId}`;
    await recordRollback(this.#pool, actionId, { kind: 'fake_reply', ref: rollbackRef });
    await finishSucceeded(this.#pool, {
      actionId,
      proposalId,
      cause,
      identity: X3_IDENTITY,
      response: { sent: true, mode: 'fake' },
      rollback: { kind: 'fake_reply', ref: rollbackRef },
      externalRef: rollbackRef,
      inside: async (tx) => {
        await tx.query(
          `INSERT INTO retention_reply_sends (id, reply_id, rollback_ref) VALUES ($1, $2, $3)
           ON CONFLICT (reply_id) DO NOTHING`,
          [uuidv7(), target.replyId, rollbackRef],
        );
        await emit(tx, {
          type: 'retention.reply.sent',
          subject: { type: 'retention_reply', id: target.replyId },
          actor: X3_IDENTITY.actor,
          payload: { replyId: target.replyId, signalId: target.signalId, rollbackRef },
          correlationId: cause.correlationId,
          causationId: cause.causationId,
          idempotencyKey: `retention.reply.sent:${actionId}`,
        });
      },
    });
    this.#log.info({ proposalId, replyId: target.replyId }, 'resposta pré-venda enviada (falso)');
    return { outcome: 'sent_fake' };
  }
}
