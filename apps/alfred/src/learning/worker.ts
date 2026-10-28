/**
 * O worker da fila `learning.instruct` (alfred-agents; M11; T-1104): roda o Instrutor (A10). Nasce de `defineWorker`, então com o kill switch no
 * nível 3 nenhuma lição começa (o job fica adiado, não perdido). Job malformado nunca vai funcionar: registrado e descartado. Falha do trabalho
 * (saída inválida, orçamento) fica na tarefa e NÃO se repete sozinha (`retryLimit: 0`, INV-011).
 */
import { InstructorJob } from '@homefy/contracts/agents';
import type { Pool } from '@homefy/db';
import type { AgentRuntime } from '../agents/runtime';
import { noopLogger, type Logger } from '../lib/logger';
import type { JobQueue } from '../lib/queue';
import { defineWorker } from '../lib/worker';
import { LEARNING_QUEUES } from './queues';

export async function registerInstructorWorker(options: {
  jobs: JobQueue;
  db: Pool;
  runtime: AgentRuntime;
  logger?: Logger;
  pollingIntervalSeconds?: number;
}): Promise<void> {
  const log = options.logger ?? noopLogger;
  await defineWorker<object>({
    name: 'learning-instruct',
    queue: LEARNING_QUEUES.instruct,
    jobs: options.jobs,
    db: options.db,
    logger: log,
    ...(options.pollingIntervalSeconds === undefined
      ? {}
      : { pollingIntervalSeconds: options.pollingIntervalSeconds }),
    handler: async (queued) => {
      const parsed = InstructorJob.safeParse(queued.data);
      if (!parsed.success) {
        log.error(
          { jobId: queued.id },
          'pedido ao Instrutor malformado descartado (nunca vai funcionar)',
        );
        return;
      }
      const result = await options.runtime.runInstructor(parsed.data);
      log.info(
        { jobId: queued.id, kind: parsed.data.kind, result },
        'tarefa do Instrutor terminou',
      );
    },
  });
}
