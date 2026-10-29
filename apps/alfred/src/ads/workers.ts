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
import type { TestScaleEngine } from './test-scale';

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

/**
 * A rodada diária da regra teste→escala (M12; ADR-055 §5; T-1210), como a retro semanal: o agendador a enfileira no horário de `knowledge/ops/ads.yaml`,
 * no relógio da loja, e ele mesmo a consome (lê `limits` e as métricas). Independe da Meta estar ligada: em modo falso o e2e semeia as métricas.
 */
export function testVerdictSchedule(config: AdsConfig, timeZone: string): DailySchedule {
  return {
    name: 'ads.test_verdict',
    at: config.test_verdict.at,
    timeZone,
    queue: ADS_QUEUES.testVerdict,
    data: {},
  };
}

/** O worker da rodada teste→escala: roda no agendador (`scheduler_rw`), sem tentativa automática (fila `retryLimit: 0`). */
export async function registerTestVerdictWorker(options: {
  jobs: JobQueue;
  db: Pool;
  engine: TestScaleEngine;
  logger?: Logger;
  pollingIntervalSeconds?: number;
}): Promise<void> {
  const log = options.logger ?? noopLogger;
  await defineWorker<object>({
    name: 'ads-test-verdict',
    queue: ADS_QUEUES.testVerdict,
    jobs: options.jobs,
    db: options.db,
    logger: log,
    concurrency: 1,
    ...(options.pollingIntervalSeconds === undefined
      ? {}
      : { pollingIntervalSeconds: options.pollingIntervalSeconds }),
    handler: async (queued) => {
      const report = await options.engine.run();
      log.info({ jobId: queued.id, report }, 'rodada teste→escala concluída');
    },
  });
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
