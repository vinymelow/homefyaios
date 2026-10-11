/**
 * O worker do orquestrador (alfred-scheduler; INV-014): nasce de `defineWorker`, então com o kill switch no nível 3 ele não
 * anda nenhuma execução (o job fica adiado, não perdido). O evento só diz ONDE olhar; `Orchestrator.handleEvent` relê o estado
 * e decide, e é idempotente: o pg-boss pode entregar o job duas vezes.
 */
import type { Pool } from '@homefy/db';
import { loadEvent, type EventJob } from '../ledger/event-job';
import { noopLogger, type Logger } from '../lib/logger';
import type { JobQueue } from '../lib/queue';
import { defineWorker } from '../lib/worker';
import type { Orchestrator } from './engine';
import { ORCHESTRATOR_QUEUES } from './queues';

export interface OrchestratorWorkersOptions {
  jobs: JobQueue;
  /** Pool do `scheduler_rw`: lê o kill switch e os eventos. */
  db: Pool;
  orchestrator: Orchestrator;
  logger?: Logger;
  /** De quanto em quanto tempo olhar a fila quando está vazia, em segundos. Os testes encurtam. */
  pollingIntervalSeconds?: number;
}

export async function registerOrchestratorWorkers(
  options: OrchestratorWorkersOptions,
): Promise<void> {
  const { jobs, db, orchestrator } = options;
  await defineWorker<EventJob>({
    name: 'orchestrator',
    queue: ORCHESTRATOR_QUEUES.events,
    jobs,
    db,
    logger: options.logger ?? noopLogger,
    ...(options.pollingIntervalSeconds === undefined
      ? {}
      : { pollingIntervalSeconds: options.pollingIntervalSeconds }),
    handler: async (job) => {
      await orchestrator.handleEvent(await loadEvent(db, job.data.eventId));
    },
  });
}
