/**
 * O worker e a varredura das DMs do X6 (M15; ADR-073 ponto 4): `executor.x6` é a fila do comentário com a palavra. Cada job é UM comentário
 * (`X6Executor.handleComment`); a chave de deduplicação é `<plataforma>:<id do comentário>` e a linha de `social_messages` garante uma DM só.
 * Nasce de `defineWorker` com o kill switch a partir do nível 2: com a operação em "pausar", nenhuma DM sai (o job fica adiado, não perdido).
 */
import { SocialPlatform, MetaObjectId } from '@homefy/contracts/social';
import type { Pool } from '@homefy/db';
import { z } from 'zod';
import { noopLogger, type Logger } from '../lib/logger';
import type { JobQueue } from '../lib/queue';
import { defineWorker } from '../lib/worker';
import { EXECUTOR_QUEUES } from './queues';
import type { X6Executor } from './x6-social';

/** O job vem do webhook (o `alfred-api`): conferido de novo aqui, nada além da chave do comentário. */
const X6Job = z.strictObject({ platform: SocialPlatform, commentId: MetaObjectId });

export interface X6WorkerOptions {
  jobs: JobQueue;
  /** Pool do `executor_rw`: lê o kill switch. */
  db: Pool;
  executor: X6Executor;
  logger?: Logger;
  pollingIntervalSeconds?: number;
}

export async function registerX6Worker(options: X6WorkerOptions): Promise<void> {
  const log = options.logger ?? noopLogger;
  await defineWorker<z.infer<typeof X6Job>>({
    name: 'executor-x6',
    queue: EXECUTOR_QUEUES.x6,
    jobs: options.jobs,
    db: options.db,
    logger: log,
    freezeAtLevel: 2,
    ...(options.pollingIntervalSeconds === undefined
      ? {}
      : { pollingIntervalSeconds: options.pollingIntervalSeconds }),
    handler: async (job) => {
      const parsed = X6Job.safeParse(job.data);
      if (!parsed.success) {
        log.warn({ jobId: job.id }, 'job do X6 fora do formato: descartado');
        return;
      }
      const result = await options.executor.handleComment(parsed.data);
      log.info({ platform: parsed.data.platform, ...result }, 'comentário tratado pelo X6');
    },
  });
}

export interface X6SweeperOptions {
  executor: X6Executor;
  jobs: JobQueue;
  /** Padrão: 60 s. */
  intervalMs?: number;
  logger?: Logger;
}

/** O temporizador da varredura das DMs: só enfileira; quem decide é o job, sob o kill switch. */
export class X6Sweeper {
  readonly #options: X6SweeperOptions;
  #timer: NodeJS.Timeout | null = null;
  #inFlight: Promise<number> | null = null;

  constructor(options: X6SweeperOptions) {
    this.#options = options;
  }

  start(): void {
    if (this.#timer) return;
    this.#timer = setInterval(() => void this.runOnce(), this.#options.intervalMs ?? 60_000);
    this.#timer.unref();
  }

  async stop(): Promise<void> {
    if (this.#timer) clearInterval(this.#timer);
    this.#timer = null;
    await this.#inFlight?.catch(() => undefined);
  }

  runOnce(): Promise<number> {
    this.#inFlight ??= this.#options.executor
      .sweepComments(this.#options.jobs)
      .catch((error: unknown) => {
        (this.#options.logger ?? noopLogger).error(
          { err: error },
          'a varredura do X6 falhou; nova tentativa no próximo intervalo',
        );
        return 0;
      })
      .finally(() => {
        this.#inFlight = null;
      });
    return this.#inFlight;
  }
}
