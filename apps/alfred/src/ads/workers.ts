/**
 * O worker da ingestão (M6; ADR-047 ponto 8): nasce de `defineWorker` (INV-014), então com o kill switch no nível 3 nada é lido da Meta;
 * o job fica adiado, não perdido. Depois de ingerir, acorda o E1 (`afterIngest`), na mesma passada: o E1 sempre lê o dado que acabou de
 * chegar, e se a ingestão falha ele nem roda (sem dado novo, sem proposta, INV-011).
 */
import type { Pool } from '@homefy/db';
import { noopLogger, type Logger } from '../lib/logger';
import type { JobQueue } from '../lib/queue';
import { defineWorker } from '../lib/worker';
import type { DailySchedule } from '../jobs/daily';
import type { AdsConfig } from './config';
import type { AdsIngest, IngestSummary } from './ingest';
import { ADS_QUEUES } from './queues';

/** O que o agendador enfileira em `ads.ingest`. */
export interface IngestJob {
  trigger: 'schedule' | 'manual';
  dueAt?: string;
}

/** As oito passadas do dia (`knowledge/ops/ads.yaml`), no relógio de parede do fuso da loja. */
export function adsSchedules(config: AdsConfig, timeZone: string): DailySchedule[] {
  return config.ingest.at.map((at) => ({
    name: `ads.ingest.${at.replace(':', '')}`,
    at,
    timeZone,
    queue: ADS_QUEUES.ingest,
    data: { trigger: 'schedule' } satisfies IngestJob,
  }));
}

export interface AdsWorkersOptions {
  jobs: JobQueue;
  /** Pool do `scheduler_rw`: lê o kill switch. */
  db: Pool;
  ingest: AdsIngest;
  /** O que roda quando a ingestão termina bem (o E1). Um erro aqui falha o job e a fila tenta de novo. */
  afterIngest?: (summary: IngestSummary) => Promise<void>;
  logger?: Logger;
  pollingIntervalSeconds?: number;
}

export async function registerAdsWorkers(options: AdsWorkersOptions): Promise<void> {
  const logger = options.logger ?? noopLogger;
  await defineWorker<IngestJob>({
    name: 'ads-ingest',
    queue: ADS_QUEUES.ingest,
    jobs: options.jobs,
    db: options.db,
    logger,
    concurrency: 1,
    ...(options.pollingIntervalSeconds === undefined
      ? {}
      : { pollingIntervalSeconds: options.pollingIntervalSeconds }),
    handler: async () => {
      const summary = await options.ingest.run();
      logger.info(
        {
          contas: summary.accounts.map((a) => ({
            conta: a.accountExternalId,
            ingerivel: a.ingestible,
            revisoes: a.revisions,
          })),
        },
        'métricas da Meta ingeridas',
      );
      await options.afterIngest?.(summary);
    },
  });
}
