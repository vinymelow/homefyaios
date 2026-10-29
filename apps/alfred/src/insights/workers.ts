/** Os workers da retro semanal (M7; T-712): o do agendador (calcula) e o do processo dos agentes (roda o A8). */
import type { Pool } from '@homefy/db';
import type { AgentRuntime } from '../agents/runtime';
import { noopLogger, type Logger } from '../lib/logger';
import type { JobQueue } from '../lib/queue';
import { defineWorker } from '../lib/worker';
import { prepareWeeklyRetro } from './prepare';
import { INSIGHT_QUEUES, InsightRetroJob } from './queues';

export async function registerInsightPrepareWorker(options: {
  jobs: JobQueue;
  db: Pool;
  timeZone: string;
  logger?: Logger;
  pollingIntervalSeconds?: number;
  /** A meta de "certo de primeira" (`quality.target_adjust_rounds`; ADR-055 §3), para a entrada do A8. */
  targetAdjustRounds?: number;
}): Promise<void> {
  const log = options.logger ?? noopLogger;
  await defineWorker<object>({
    name: 'insights-weekly',
    queue: INSIGHT_QUEUES.weekly,
    jobs: options.jobs,
    db: options.db,
    logger: log,
    ...(options.pollingIntervalSeconds === undefined
      ? {}
      : { pollingIntervalSeconds: options.pollingIntervalSeconds }),
    handler: async (queued) => {
      const outcome = await prepareWeeklyRetro(
        {
          pool: options.db,
          jobs: options.jobs,
          timeZone: options.timeZone,
          logger: log,
          ...(options.targetAdjustRounds === undefined
            ? {}
            : { targetAdjustRounds: options.targetAdjustRounds }),
        },
        queued.data,
      );
      log.info({ jobId: queued.id, outcome }, 'retro semanal preparada');
    },
  });
}

export async function registerInsightRetroWorker(options: {
  jobs: JobQueue;
  db: Pool;
  runtime: AgentRuntime;
  logger?: Logger;
  pollingIntervalSeconds?: number;
}): Promise<void> {
  const log = options.logger ?? noopLogger;
  await defineWorker<object>({
    name: 'insights-retro',
    queue: INSIGHT_QUEUES.retro,
    jobs: options.jobs,
    db: options.db,
    logger: log,
    ...(options.pollingIntervalSeconds === undefined
      ? {}
      : { pollingIntervalSeconds: options.pollingIntervalSeconds }),
    handler: async (queued) => {
      const parsed = InsightRetroJob.safeParse(queued.data);
      if (!parsed.success) {
        log.error(
          { jobId: queued.id },
          'pedido de retro malformado descartado (nunca vai funcionar)',
        );
        return;
      }
      const result = await options.runtime.runInsightRetro(parsed.data);
      log.info({ jobId: queued.id, result }, 'retro semanal terminou');
    },
  });
}
