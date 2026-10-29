/**
 * A varredura do executor (ADR-036, ponto 1): a cada `EXECUTOR_SWEEP_SECONDS` procura o que o aviso do Ledger não entregou e
 * enfileira em `executor.run`: propostas liberadas (`allowed` ou `approved`) ainda sem ação e ações `started` paradas além de
 * `EXECUTOR_STALE_SECONDS`. Um aviso perdido nunca é uma publicação perdida; um aviso repetido nunca é uma publicação dupla,
 * porque o laço é idempotente (a chave `x1:<proposalId>` e o estado gravado antes de cada efeito). A fila `executor.run` é
 * `short`: enquanto um job da proposta espera, a varredura não empilha outro (a `singletonKey` é o id da proposta).
 *
 * É um temporizador, não um worker: só enfileira. Quem executa é o worker, sob o kill switch.
 */
import { noopLogger, type Logger } from '../lib/logger';
import type { JobQueue } from '../lib/queue';
import { EXECUTOR_QUEUES } from './queues';
import type { SweepJob } from './worker';
import type { X1Executor } from './x1';

export interface ExecutorSweeperOptions {
  /** O X1 (a loja). `null`: loja não conectada (ADR-053): a varredura só olha os outros executores. */
  executor: X1Executor | null;
  /** Outros executores que também têm propostas liberadas e ações paradas a retomar (o X2, M6). */
  also?: readonly Pick<X1Executor, 'pending'>[];
  jobs: JobQueue;
  /** Padrão: 30 s. */
  intervalMs?: number;
  /** Quantas propostas por varredura. Padrão: 20. */
  limit?: number;
  logger?: Logger;
}

export class ExecutorSweeper {
  readonly #executor: X1Executor | null;
  readonly #also: readonly Pick<X1Executor, 'pending'>[];
  readonly #jobs: JobQueue;
  readonly #intervalMs: number;
  readonly #limit: number;
  readonly #log: Logger;
  #timer: NodeJS.Timeout | null = null;
  #inFlight: Promise<number> | null = null;

  constructor(options: ExecutorSweeperOptions) {
    this.#executor = options.executor;
    this.#also = options.also ?? [];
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

  /** Uma varredura; devolve quantas propostas foram enfileiradas. Chamadas simultâneas se fundem; uma falha vai para o log. */
  runOnce(): Promise<number> {
    this.#inFlight ??= this.#sweep()
      .catch((error: unknown) => {
        this.#log.error(
          { err: error },
          'a varredura do executor falhou; nova tentativa no próximo intervalo',
        );
        return 0;
      })
      .finally(() => {
        this.#inFlight = null;
      });
    return this.#inFlight;
  }

  async #sweep(): Promise<number> {
    const proposalIds = [
      ...(this.#executor === null ? [] : await this.#executor.pending(this.#limit)),
      ...(await Promise.all(this.#also.map((e) => e.pending(this.#limit)))).flat(),
    ];
    for (const proposalId of proposalIds) {
      const job: SweepJob = { proposalId, trigger: 'sweep' };
      await this.#jobs.send(EXECUTOR_QUEUES.run, job, { singletonKey: proposalId });
    }
    if (proposalIds.length > 0) {
      this.#log.info(
        { propostas: proposalIds.length },
        'a varredura reenfileirou propostas liberadas',
      );
    }
    return proposalIds.length;
  }
}
