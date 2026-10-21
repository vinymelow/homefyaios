/**
 * O worker da fila `discovery.batch` (alfred-agents; INV-014; G-158): consome o pedido do agendador (domingo) ou da API (lote manual)
 * e roda o lote. Nasce de `defineWorker`, então com o kill switch no nível 3 nenhum lote começa (o job fica adiado, não perdido; um lote
 * gasta crédito). Roda UM por vez neste processo.
 *
 * Job malformado nunca vai funcionar: registrado e descartado. O lote NUNCA lança por falha do trabalho (a fonte caiu, sem crédito,
 * o A1 falhou): ele fecha com o motivo. Só defeito de infraestrutura sobe — e a fila não tenta de novo (`retryLimit: 0`), porque
 * repetir um lote gastaria crédito outra vez (INV-011); o dono (ou o domingo seguinte) pede outro.
 */
import type { Pool } from '@homefy/db';
import { noopLogger, type Logger } from '../lib/logger';
import type { JobQueue } from '../lib/queue';
import { defineWorker } from '../lib/worker';
import { runDiscoveryBatch, type DiscoveryBatchDeps } from './batch';
import { DISCOVERY_QUEUES, DiscoveryJob } from './queues';

export interface DiscoveryWorkerOptions {
  jobs: JobQueue;
  /** O pool do `agents_rw`: lê o kill switch. */
  db: Pool;
  deps: DiscoveryBatchDeps;
  logger?: Logger;
  pollingIntervalSeconds?: number;
  deferSeconds?: number;
}

export async function registerDiscoveryWorker(options: DiscoveryWorkerOptions): Promise<void> {
  const log = options.logger ?? noopLogger;
  await defineWorker<object>({
    name: 'discovery-batch',
    queue: DISCOVERY_QUEUES.batch,
    jobs: options.jobs,
    db: options.db,
    logger: log,
    ...(options.pollingIntervalSeconds === undefined
      ? {}
      : { pollingIntervalSeconds: options.pollingIntervalSeconds }),
    ...(options.deferSeconds === undefined ? {} : { deferSeconds: options.deferSeconds }),
    handler: async (queued) => {
      const parsed = DiscoveryJob.safeParse(queued.data);
      if (!parsed.success) {
        log.error(
          { jobId: queued.id, problems: parsed.error.issues.map((i) => i.message).slice(0, 5) },
          'job de descoberta malformado descartado (nunca vai funcionar)',
        );
        return;
      }
      const outcome = await runDiscoveryBatch({ ...options.deps, logger: log }, parsed.data);
      log.info({ jobId: queued.id, outcome }, 'job de descoberta terminou');
    },
  });
}
