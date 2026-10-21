/**
 * O worker e a varredura do X5 (M5; ADR-041 ponto 4): `executor.x5` é a fila do andamento de um vídeo. Cada job é UMA passada do
 * laço (`X5Executor.run`): se o vídeo ainda não terminou, a própria passada devolve `waiting` e este worker agenda a seguinte com
 * atraso (`start_after`); a chave de deduplicação é o id da proposta, e a fila é `short` (no máximo um job esperando por vídeo), então
 * nem o aviso do Ledger, nem a varredura, nem a consulta agendada empilham passadas repetidas (G-100). Nasce de `defineWorker`:
 * com o kill switch no nível 3 nada avança (o job fica adiado, não perdido; INV-014).
 */
import type { Pool } from '@homefy/db';
import { noopLogger, type Logger } from '../lib/logger';
import type { JobQueue } from '../lib/queue';
import { defineWorker } from '../lib/worker';
import { EXECUTOR_QUEUES } from './queues';
import type { X5Executor, X5Trigger } from './x5';
import type { X5ImageExecutor } from './x5-images';

export interface X5Job {
  proposalId: string;
  trigger: X5Trigger;
}

/** Enfileira uma passada do X5 para este vídeo (a chave de deduplicação é a proposta). */
export const enqueueX5 = (
  jobs: JobQueue,
  job: X5Job,
  options: { startAfterSeconds?: number } = {},
): Promise<string | null> =>
  jobs.send(EXECUTOR_QUEUES.x5, job, {
    singletonKey: job.proposalId,
    ...(options.startAfterSeconds === undefined
      ? {}
      : { startAfterSeconds: options.startAfterSeconds }),
  });

export interface X5WorkerOptions {
  jobs: JobQueue;
  /** Pool do `executor_rw`: lê o kill switch. */
  db: Pool;
  executor: X5Executor;
  /** O X5 de imagens (M5b): a proposta `image.generate` vai a ele, de uma passada só (a imagem é síncrona). */
  images?: X5ImageExecutor;
  logger?: Logger;
  /** De quanto em quanto tempo olhar a fila quando está vazia, em segundos. Os testes encurtam. */
  pollingIntervalSeconds?: number;
}

export async function registerX5Worker(options: X5WorkerOptions): Promise<void> {
  const { jobs, db, executor } = options;
  const log = options.logger ?? noopLogger;
  await defineWorker<X5Job>({
    name: 'executor-x5',
    queue: EXECUTOR_QUEUES.x5,
    jobs,
    db,
    logger: log,
    ...(options.pollingIntervalSeconds === undefined
      ? {}
      : { pollingIntervalSeconds: options.pollingIntervalSeconds }),
    handler: async (job) => {
      const { proposalId, trigger } = job.data;
      if (options.images && (await options.images.owns(proposalId))) {
        const done = await options.images.run(proposalId, {
          trigger: trigger === 'resume' ? 'resume' : 'event',
        });
        log.info({ proposalId, trigger, resultado: done.kind }, 'passada da imagem concluída');
        return;
      }
      const outcome = await executor.run(proposalId, { trigger });
      if (outcome.kind === 'waiting') {
        await enqueueX5(
          jobs,
          { proposalId, trigger: 'poll' },
          { startAfterSeconds: outcome.seconds },
        );
      }
      log.info({ proposalId, trigger, resultado: outcome.kind }, 'passada do vídeo concluída');
    },
  });
}

export interface X5SweeperOptions {
  executor: X5Executor;
  /** O X5 de imagens (M5b): a varredura enfileira também as imagens liberadas e as paradas. */
  images?: X5ImageExecutor;
  jobs: JobQueue;
  /** Padrão: 30 s. */
  intervalMs?: number;
  /** Quantos vídeos por varredura. Padrão: 20. */
  limit?: number;
  logger?: Logger;
}

/**
 * A varredura do X5: a rede de segurança de `executor.x5`. A cada intervalo enfileira (1) propostas de vídeo liberadas que o aviso do
 * Ledger não entregou e (2) vídeos em geração que não andam além de `X5_STALE_SECONDS` (a cadeia de consultas morreu). Nunca paga
 * nada: só enfileira; quem age é o worker, sob o kill switch.
 */
export class X5Sweeper {
  readonly #executor: X5Executor;
  readonly #images: X5ImageExecutor | null;
  readonly #jobs: JobQueue;
  readonly #intervalMs: number;
  readonly #limit: number;
  readonly #log: Logger;
  #timer: NodeJS.Timeout | null = null;
  #inFlight: Promise<number> | null = null;

  constructor(options: X5SweeperOptions) {
    this.#executor = options.executor;
    this.#images = options.images ?? null;
    this.#jobs = options.jobs;
    this.#intervalMs = options.intervalMs ?? 30_000;
    this.#limit = options.limit ?? 20;
    this.#log = options.logger ?? noopLogger;
  }

  start(): void {
    if (this.#timer) return;
    this.#timer = setInterval(() => void this.runOnce().catch(() => undefined), this.#intervalMs);
    this.#timer.unref();
  }

  async stop(): Promise<void> {
    if (this.#timer) clearInterval(this.#timer);
    this.#timer = null;
    await this.#inFlight?.catch(() => undefined);
  }

  /** Uma varredura; devolve quantos vídeos foram enfileirados. Chamadas simultâneas se fundem; uma falha vai para o log. */
  runOnce(): Promise<number> {
    this.#inFlight ??= this.#sweep()
      .catch((error: unknown) => {
        this.#log.error(
          { err: error },
          'a varredura do X5 falhou; nova tentativa no próximo intervalo',
        );
        return 0;
      })
      .finally(() => {
        this.#inFlight = null;
      });
    return this.#inFlight;
  }

  async #sweep(): Promise<number> {
    const work = [
      ...(await this.#executor.pending(this.#limit)),
      ...((await this.#images?.pending(this.#limit)) ?? []),
    ];
    for (const item of work) {
      await enqueueX5(this.#jobs, {
        proposalId: item.proposalId,
        trigger: item.kind === 'resume' ? 'resume' : 'event',
      });
    }
    if (work.length > 0) {
      this.#log.info({ itens: work.length }, 'a varredura do X5 reenfileirou vídeos e imagens');
    }
    return work.length;
  }
}
