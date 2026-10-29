/**
 * O vigia da lição (M11; ADR-049 §2; ROADMAP T-1106): "aprender só do que o dono aprovou". Roda no `alfred-scheduler`, sem modelo, na fila
 * `learning.events` (assinante do Ledger). A cada aprovação de entrega — o rascunho de e-mail colado no Klaviyo (`retention.draft.pasted`), um
 * cartão aprovado (`approval.decided`: a página, o brief da rodada, os concorrentes, as imagens, o plano), um vídeo aprovado
 * (`creative.reviewed`) — procura as queixas do dono sobre uma versão ANTERIOR da mesma entrega que ainda não viraram lição, e pede ao
 * Instrutor uma por queixa (`learning.instruct`). O evento só diz onde olhar: tudo é relido do banco, e repetir não pede duas vezes (a tarefa do
 * Instrutor tem chave e o vigia confere que ela ainda não existe).
 */
import { parsePayload } from '@homefy/contracts';
import { InstructorJob } from '@homefy/contracts/agents';
import type { FeedbackTargetKind } from '@homefy/contracts/learning';
import type { Pool, Queryable } from '@homefy/db';
import { loadEvent, type EventJob, type StoredEvent } from '../ledger/event-job';
import { noopLogger, type Logger } from '../lib/logger';
import type { JobQueue } from '../lib/queue';
import { defineWorker } from '../lib/worker';
import { isLaterVersion, readDelivery, type Delivery } from './deliveries';
import { deliveriesOfProposal, type DeliveryRef } from './proposal-delivery';
import { LEARNING_QUEUES } from './queues';

/** As propostas cuja aprovação valeu (o motor não a anulou). */
const APPROVED_STATUSES = ['approved', 'allowed', 'executing', 'executed'];

/** O que o dono aprovou, segundo o evento (relido do banco). */
export async function approvedDeliveries(
  db: Queryable,
  event: StoredEvent,
): Promise<DeliveryRef[]> {
  switch (event.type) {
    case 'retention.draft.pasted':
      return [{ kind: 'retention_draft', id: event.subject_id }];
    case 'creative.reviewed': {
      const { decision } = parsePayload('creative.reviewed', event.payload);
      return decision === 'approved' ? [{ kind: 'creative', id: event.subject_id }] : [];
    }
    case 'approval.decided': {
      const { proposalId, decision } = parsePayload('approval.decided', event.payload);
      if (decision !== 'approve') return [];
      const { rows } = await db.query<{
        action_type: string;
        payload: unknown;
        status: string;
        selection: unknown;
      }>(
        `SELECT p.action_type, p.payload, p.status, a.selection
           FROM proposals p JOIN approvals a ON a.proposal_id = p.id WHERE p.id = $1`,
        [proposalId],
      );
      const row = rows[0];
      if (!row || !APPROVED_STATUSES.includes(row.status)) return [];
      const selection = Array.isArray(row.selection)
        ? row.selection.filter((n): n is number => Number.isInteger(n))
        : null;
      return deliveriesOfProposal(row.action_type, row.payload, selection);
    }
    default:
      return [];
  }
}

/** As queixas que esta aprovação responde: do mesmo agente, sobre uma versão anterior da mesma entrega, e que ainda não viraram lição. */
export async function feedbackAnsweredBy(db: Queryable, approved: Delivery): Promise<string[]> {
  if (approved.agent === null) return [];
  const { rows } = await db.query<{
    id: string;
    target_kind: FeedbackTargetKind;
    target_id: string;
  }>(
    `SELECT f.id, f.target_kind, f.target_id
       FROM owner_feedback f
      WHERE f.agent = $1 AND f.product_id IS NOT DISTINCT FROM $2
        AND NOT EXISTS (SELECT 1 FROM agent_tasks t WHERE t.agent = 'A10' AND t.input #>> '{job,feedbackId}' = f.id::text)
      ORDER BY f.created_at, f.id`,
    [approved.agent, approved.productId],
  );
  const answered: string[] = [];
  for (const row of rows) {
    const reported = await readDelivery(db, { kind: row.target_kind, id: row.target_id });
    if (reported && isLaterVersion(reported, approved)) answered.push(row.id);
  }
  return answered;
}

export interface LearningWatcherDeps {
  /** Pool do `scheduler_rw`: lê o Ledger, as entregas e as queixas. */
  pool: Pool;
  jobs: JobQueue;
  logger?: Logger;
}

/** Trata UM evento: pede ao Instrutor uma lição por queixa respondida. Devolve quantas pediu. */
export async function handleLearningEvent(
  deps: LearningWatcherDeps,
  event: StoredEvent,
): Promise<number> {
  let sent = 0;
  for (const ref of await approvedDeliveries(deps.pool, event)) {
    const approved = await readDelivery(deps.pool, ref);
    if (!approved) continue;
    for (const feedbackId of await feedbackAnsweredBy(deps.pool, approved)) {
      const job = InstructorJob.parse({
        kind: 'lesson',
        feedbackId,
        approved: ref,
        adjust: null,
        correlationId: event.correlation_id,
      });
      // Repetir o evento não dobra a lição: a tarefa do Instrutor tem chave (`lesson:<queixa>:first`) e não roda duas vezes.
      await deps.jobs.send(LEARNING_QUEUES.instruct, job);
      sent += 1;
      (deps.logger ?? noopLogger).info(
        { feedbackId, approved: ref, eventId: event.id },
        'versão aprovada depois de uma queixa: lição pedida ao Instrutor',
      );
    }
  }
  return sent;
}

export async function registerLearningWatcher(
  deps: LearningWatcherDeps & { pollingIntervalSeconds?: number },
): Promise<void> {
  await defineWorker<EventJob>({
    name: 'learning-watcher',
    queue: LEARNING_QUEUES.events,
    jobs: deps.jobs,
    db: deps.pool,
    logger: deps.logger ?? noopLogger,
    ...(deps.pollingIntervalSeconds === undefined
      ? {}
      : { pollingIntervalSeconds: deps.pollingIntervalSeconds }),
    handler: async (job) => {
      await handleLearningEvent(deps, await loadEvent(deps.pool, job.data.eventId));
    },
  });
}
