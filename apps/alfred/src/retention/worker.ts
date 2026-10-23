/**
 * O worker da fila `retention.draft` (alfred-agents; M7; T-722; G-179): consome o pedido do dono (feito pelo Jarvis, via `alfred-api`) e roda o A9.
 * Nasce de `defineWorker`, então com o kill switch no nível 3 nenhum rascunho começa (o job fica adiado, não perdido; um rascunho gasta modelo).
 * Job malformado nunca vai funcionar: registrado e descartado. Falha do trabalho (saída inválida, orçamento) fica na tarefa e NÃO se repete
 * sozinha (`retryLimit: 0`): o dono pede outro (INV-011).
 */
import type { Pool } from '@homefy/db';
import type { AgentRuntime } from '../agents/runtime';
import { noopLogger, type Logger } from '../lib/logger';
import type { JobQueue } from '../lib/queue';
import { defineWorker } from '../lib/worker';
import { RETENTION_QUEUES, RetentionDraftJob } from './queues';

export async function registerRetentionDraftWorker(options: {
  jobs: JobQueue;
  db: Pool;
  runtime: AgentRuntime;
  logger?: Logger;
  pollingIntervalSeconds?: number;
}): Promise<void> {
  const log = options.logger ?? noopLogger;
  await defineWorker<object>({
    name: 'retention-draft',
    queue: RETENTION_QUEUES.draft,
    jobs: options.jobs,
    db: options.db,
    logger: log,
    ...(options.pollingIntervalSeconds === undefined
      ? {}
      : { pollingIntervalSeconds: options.pollingIntervalSeconds }),
    handler: async (queued) => {
      const parsed = RetentionDraftJob.safeParse(queued.data);
      if (!parsed.success) {
        log.error(
          { jobId: queued.id },
          'pedido de rascunho malformado descartado (nunca vai funcionar)',
        );
        return;
      }
      const result = await options.runtime.runRetentionDraft(parsed.data);
      log.info({ jobId: queued.id, result }, 'rascunho de e-mail terminou');
    },
  });
}
