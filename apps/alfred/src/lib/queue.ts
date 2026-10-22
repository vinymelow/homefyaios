/**
 * Porta da fila de jobs (ADR-005, ADR-031). O resto da Alfred depende desta interface; o pg-boss é detalhe
 * do adaptador, e a linha de versão se troca aqui sem tocar no despachante nem nos consumidores.
 *
 * A propriedade que importa: `send` pode ser feito DENTRO da transação de quem chama (`tx`). Se a transação
 * desfaz, o job não existe; se confirma, o job existe. É isso que fecha a lacuna entre "gravei o evento" e
 * "enfileirei o trabalho" (IMPLEMENTATION.md §6.1).
 */
import type { Pool, Queryable } from '@homefy/db';
import { PgBoss, type Db } from 'pg-boss';
import { noopLogger, type Logger } from './logger';

export interface QueuedJob<T = unknown> {
  id: string;
  queue: string;
  data: T;
}

export interface SendOptions {
  /**
   * Chave de um job único. SÓ tem efeito em fila de política `short` (no máximo um job esperando por chave), `singleton`, `stately`
   * ou `exclusive` (`QueueSpec.policy`, definida pelo migrador); na `standard` o pg-boss não deduplica nada. Nesse caso `send`
   * devolve `null` quando o job foi recusado. A dedupe permanente é do chamador.
   */
  singletonKey?: string;
  /** Conexão com a transação aberta de quem chama; sem ela, o job é enfileirado numa transação própria. */
  tx?: Queryable;
  /** Só fica disponível para processamento depois deste atraso, em segundos. */
  startAfterSeconds?: number;
}

export interface WorkOptions {
  /** Quantos jobs buscar por vez. Padrão: 1. */
  concurrency?: number;
  /** De quanto em quanto tempo olhar a fila quando está vazia, em segundos (mínimo 0,5). Padrão: 2. */
  pollingIntervalSeconds?: number;
}

export interface JobQueue {
  start(): Promise<void>;
  stop(): Promise<void>;
  /** Falha se a fila não existir. As filas são criadas pelo migrador (DDL); ver `installQueueSchema`. */
  assertQueues(names: readonly string[]): Promise<void>;
  send(queue: string, data: object, options?: SendOptions): Promise<string | null>;
  work<T>(
    queue: string,
    handler: (job: QueuedJob<T>) => Promise<void>,
    options?: WorkOptions,
  ): Promise<void>;
}

export interface PgBossQueueOptions {
  /** Pool do papel que usa a fila (ex.: `scheduler_rw`). O pg-boss não abre conexões próprias. */
  pool: Pool;
  /** Apenas UM processo supervisiona a fila (expira, arquiva, limpa): o alfred-scheduler. */
  supervise?: boolean;
  /** Os erros internos do pg-boss (supervisão, polling) vão para o log; sem isto seriam engolidos. */
  logger?: Logger;
  /** Intervalos da supervisão, em segundos (padrão do pg-boss: 60). Os testes os encurtam. */
  superviseIntervalSeconds?: number;
}

/**
 * Liga o pg-boss a uma conexão nossa. Devolve o resultado do `pg` COMO ESTÁ: consultas com várias instruções voltam
 * como uma lista de resultados, e o pg-boss conta com esse formato (achatar para `{ rows }` quebra a supervisão).
 */
const asDb = (db: Queryable): Db => ({
  executeSql: async (text, values) =>
    (await db.query(text, values as unknown[] | undefined)) as unknown as { rows: unknown[] },
});

/** O que o pg-boss sabe de um worker deste processo: base do vigia (`watchWorkers`) que avisa quando um deles para de buscar jobs. */
export interface WorkerHealth {
  queue: string;
  state: string;
  /** Jobs na mão do worker agora (o lote em andamento). */
  holding: number;
  lastFetchedAt: Date | null;
  lastJobStartedAt: Date | null;
  lastJobEndedAt: Date | null;
  lastError: string | null;
  lastErrorAt: Date | null;
}

export class PgBossQueue implements JobQueue {
  readonly #boss: PgBoss;
  #watch: NodeJS.Timeout | null = null;

  constructor(options: PgBossQueueOptions) {
    const log = options.logger ?? noopLogger;
    this.#boss = new PgBoss({
      db: asDb(options.pool),
      schema: 'pgboss',
      // O esquema e as filas são do migrador (administrador): o processo da aplicação não faz DDL.
      migrate: false,
      createSchema: false,
      supervise: options.supervise ?? false,
      schedule: false,
      // A supervisão roda com o papel da aplicação, que NÃO é dono do esquema: nada de reconstruir índices nem de
      // inspecionar o vacuum do servidor (exigem dono ou superusuário). O que sobra é expirar, arquivar e limpar.
      reindex: false,
      monitorVacuum: false,
      persistWarnings: false,
      ...(options.superviseIntervalSeconds === undefined
        ? {}
        : {
            superviseIntervalSeconds: options.superviseIntervalSeconds,
            maintenanceIntervalSeconds: options.superviseIntervalSeconds,
            monitorIntervalSeconds: options.superviseIntervalSeconds,
          }),
    });
    // Sem ouvinte, um 'error' do EventEmitter derrubaria o processo.
    this.#boss.on('error', (err: unknown) => log.error({ err }, 'erro interno da fila (pg-boss)'));
  }

  async start(): Promise<void> {
    await this.#boss.start();
  }

  async stop(): Promise<void> {
    if (this.#watch !== null) clearInterval(this.#watch);
    this.#watch = null;
    await this.#boss.stop({ close: false, graceful: true });
  }

  /** O estado de cada worker deste processo, como o pg-boss o guarda. */
  workerHealth(): WorkerHealth[] {
    return this.#boss.getWipData().map((w) => ({
      queue: w.name,
      state: w.state,
      holding: w.count,
      lastFetchedAt: w.lastFetchedOn === null ? null : new Date(w.lastFetchedOn),
      lastJobStartedAt: w.lastJobStartedOn === null ? null : new Date(w.lastJobStartedOn),
      lastJobEndedAt: w.lastJobEndedOn === null ? null : new Date(w.lastJobEndedOn),
      lastError:
        w.lastError === null ? null : String((w.lastError as Error).message ?? w.lastError),
      lastErrorAt: w.lastErrorOn === null ? null : new Date(w.lastErrorOn),
    }));
  }

  /**
   * Vigia dos workers: um worker que não busca há mais de `staleSeconds` (o padrão do pg-boss é buscar a cada 2 s) ou que segura o
   * mesmo lote há mais que isso está parado, e uma fila que parece vazia por causa dele não dá erro nenhum. O aviso sai a cada
   * passada em que continua parado, com o que o pg-boss sabe dele (INV-011: ver o que parou é o primeiro passo de recuperar).
   */
  watchWorkers(logger: Logger, staleSeconds = 30): void {
    if (this.#watch !== null) return;
    this.#watch = setInterval(() => {
      const now = Date.now();
      for (const w of this.workerHealth()) {
        const idleFor = w.lastFetchedAt === null ? null : (now - w.lastFetchedAt.getTime()) / 1000;
        const busyFor =
          w.holding > 0 && w.lastJobStartedAt !== null
            ? (now - w.lastJobStartedAt.getTime()) / 1000
            : null;
        if (
          (idleFor !== null && idleFor > staleSeconds) ||
          (busyFor !== null && busyFor > staleSeconds)
        ) {
          logger.warn(
            {
              ...w,
              idleSeconds: idleFor === null ? null : Math.round(idleFor),
              busySeconds: busyFor === null ? null : Math.round(busyFor),
            },
            'worker da fila parado: não busca job novo',
          );
        }
      }
    }, 10_000);
    this.#watch.unref();
  }

  async assertQueues(names: readonly string[]): Promise<void> {
    const missing: string[] = [];
    for (const name of names) {
      if ((await this.#boss.getQueue(name)) === null) missing.push(name);
    }
    if (missing.length > 0) {
      throw new Error(
        `filas inexistentes: ${missing.join(', ')}. Rode "alfred migrate" (o administrador cria as filas).`,
      );
    }
  }

  send(queue: string, data: object, options: SendOptions = {}): Promise<string | null> {
    return this.#boss.send(queue, data, {
      ...(options.singletonKey === undefined ? {} : { singletonKey: options.singletonKey }),
      ...(options.tx === undefined ? {} : { db: asDb(options.tx) }),
      ...(options.startAfterSeconds === undefined ? {} : { startAfter: options.startAfterSeconds }),
    });
  }

  async work<T>(
    queue: string,
    handler: (job: QueuedJob<T>) => Promise<void>,
    options: WorkOptions = {},
  ): Promise<void> {
    const workOptions = {
      batchSize: options.concurrency ?? 1,
      ...(options.pollingIntervalSeconds === undefined
        ? {}
        : { pollingIntervalSeconds: options.pollingIntervalSeconds }),
    };
    await this.#boss.work<T>(queue, workOptions, async (jobs) => {
      for (const job of jobs) await handler({ id: job.id, queue, data: job.data });
    });
  }
}
