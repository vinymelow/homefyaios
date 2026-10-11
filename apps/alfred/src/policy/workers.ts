/**
 * O worker do motor de políticas (alfred-api; INV-014): consome `policy.evaluate`, a fila que o despachante alimenta com cada
 * `proposal.created`. Nasce de `defineWorker`, então com o kill switch no nível 3 nenhuma proposta é avaliada (o job fica
 * adiado, não perdido). O evento só diz ONDE olhar; `PolicyEngine.evaluateProposal` relê a proposta e é idempotente.
 */
import { parsePayload } from '@homefy/contracts';
import type { Pool } from '@homefy/db';
import { loadEvent, type EventJob } from '../ledger/event-job';
import { noopLogger, type Logger } from '../lib/logger';
import type { JobQueue } from '../lib/queue';
import { defineWorker } from '../lib/worker';
import { ORCHESTRATOR_QUEUES } from '../orchestrator/queues';
import type { PolicyEngine } from './engine';

export interface PolicyWorkerOptions {
  jobs: JobQueue;
  /** Pool do `api_rw`: lê o kill switch e os eventos. */
  db: Pool;
  engine: PolicyEngine;
  logger?: Logger;
  /** De quanto em quanto tempo olhar a fila quando está vazia, em segundos. Os testes encurtam. */
  pollingIntervalSeconds?: number;
}

export async function registerPolicyWorker(options: PolicyWorkerOptions): Promise<void> {
  const { jobs, db, engine } = options;
  await defineWorker<EventJob>({
    name: 'policy',
    queue: ORCHESTRATOR_QUEUES.policy,
    jobs,
    db,
    logger: options.logger ?? noopLogger,
    ...(options.pollingIntervalSeconds === undefined
      ? {}
      : { pollingIntervalSeconds: options.pollingIntervalSeconds }),
    handler: async (job) => {
      const event = await loadEvent(db, job.data.eventId);
      const { proposalId } = parsePayload('proposal.created', event.payload);
      await engine.evaluateProposal(proposalId, {
        eventId: event.id,
        correlationId: event.correlation_id,
      });
    },
  });
}
