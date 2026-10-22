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
  /**
   * De quanto em quanto tempo cada worker deste processo olha a fila quando um `work()` não diz o seu próprio intervalo (padrão do
   * pg-boss: 2 s). Um worker pega UM job por olhada e espera o intervalo antes da próxima, então o intervalo é também a vazão máxima
   * (2 s = meio job por segundo): um surto de eventos esperava minutos (visto no CI do Compose). `QUEUE_POLL_SECONDS`, 0,5 a 10.
   */
  pollingIntervalSeconds?: number;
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

/** Jobs vencidos (prontos para buscar) que ninguém pegou, e por quê: a linha presa por outra transação, ou nada à vista. */
export interface OverdueProbe {
  queue: string;
  overdue: number;
  oldestAgeSeconds: number;
  /** A linha mais antiga está travada por outra transação (o fetch do pg-boss a PULA, `SKIP LOCKED`, sem erro). */
  locked: boolean;
  /** Sessões em andamento quando `locked` (o Postgres oculta estado e consulta das de OUTRO papel: aqui vale o que o papel enxerga). */
  lockedBy: { pid: number; app: string | null; state: string | null; query: string | null }[];
}

export class PgBossQueue implements JobQueue {
  readonly #boss: PgBoss;
  readonly #pool: Pool;
  readonly #pollingIntervalSeconds: number | undefined;
  #watch: NodeJS.Timeout | null = null;

  constructor(options: PgBossQueueOptions) {
    this.#pool = options.pool;
    this.#pollingIntervalSeconds = options.pollingIntervalSeconds;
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

  /** As filas com job vencido (`start_after` já passou) há mais de `olderThanSeconds` e ainda em `created`/`retry`, para qualquer processo. */
  async overdueQueues(
    olderThanSeconds: number,
  ): Promise<{ queue: string; overdue: number; oldestAgeSeconds: number }[]> {
    const { rows } = await this.#pool.query<{ queue: string; overdue: number; age: number }>(
      `SELECT name AS queue, count(*)::int AS overdue, round(extract(epoch FROM now() - min(created_on)))::int AS age
         FROM pgboss.job
        WHERE state < 'active' AND start_after <= now() AND created_on < now() - make_interval(secs => $1)
        GROUP BY name ORDER BY name`,
      [olderThanSeconds],
    );
    return rows.map((r) => ({ queue: r.queue, overdue: r.overdue, oldestAgeSeconds: r.age }));
  }

  /**
   * Jobs prontos para buscar (`start_after` vencido) há mais de `olderThanSeconds` que continuam em `created`/`retry`. Com o worker
   * buscando em dia, isso só acontece se o fetch do pg-boss não os enxerga: a causa mais provável é a linha estar travada por outra
   * transação (ele usa `FOR UPDATE SKIP LOCKED` e pula a linha sem erro nenhum). Nesse caso diz quem a segura.
   */
  async probeOverdue(queue: string, olderThanSeconds: number): Promise<OverdueProbe | null> {
    const { rows } = await this.#pool.query<{ id: string; n: number; age: number }>(
      `SELECT (array_agg(id ORDER BY created_on))[1]::text AS id, count(*)::int AS n,
              COALESCE(round(extract(epoch FROM now() - min(created_on))), 0)::int AS age
         FROM pgboss.job
        WHERE name = $1 AND state < 'active' AND start_after <= now() AND created_on < now() - make_interval(secs => $2)`,
      [queue, olderThanSeconds],
    );
    const head = rows[0];
    if (head === undefined || head.n === 0 || head.id === null) return null;
    const client = await this.#pool.connect();
    let locked = false;
    try {
      await client.query('BEGIN');
      try {
        await client.query('SELECT 1 FROM pgboss.job WHERE id = $1 FOR UPDATE NOWAIT', [head.id]);
      } catch (error) {
        if ((error as { code?: string }).code === '55P03') locked = true;
        else throw error;
      }
    } finally {
      await client.query('ROLLBACK').catch(() => undefined);
      client.release();
    }
    let lockedBy: OverdueProbe['lockedBy'] = [];
    if (locked) {
      const holders = await this.#pool.query<{
        pid: number;
        app: string | null;
        state: string | null;
        query: string | null;
      }>(
        `SELECT pid, application_name AS app, state, left(regexp_replace(query, '\\s+', ' ', 'g'), 120) AS query
           FROM pg_stat_activity
          WHERE datname = current_database() AND pid <> pg_backend_pid() AND backend_type = 'client backend'
            AND state IS DISTINCT FROM 'idle'
          ORDER BY state_change LIMIT 8`,
      );
      lockedBy = holders.rows;
    }
    return { queue, overdue: head.n, oldestAgeSeconds: head.age, locked, lockedBy };
  }

  /**
   * Vigia dos workers: um worker que não busca há mais de `staleSeconds` (o padrão do pg-boss é buscar a cada 2 s) ou que segura o
   * mesmo lote além disso está parado, e uma fila que parece vazia por causa dele não dá erro nenhum. Também avisa quando há job
   * vencido que ninguém pegou com o worker buscando em dia (`probeOverdue`). O aviso sai a cada passada em que continua assim, com o
   * que o pg-boss e o banco sabem (INV-011: ver o que parou é o primeiro passo de recuperar).
   */
  watchWorkers(logger: Logger, staleSeconds = 30): void {
    if (this.#watch !== null) return;
    let ticks = 0;
    this.#watch = setInterval(() => {
      const now = Date.now();
      const queues = new Set<string>();
      for (const w of this.workerHealth()) {
        queues.add(w.queue);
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
      ticks += 1;
      // Uma vez por minuto: quais workers ESTE processo tem. Um worker que some da lista não dá erro nenhum.
      if (ticks % 6 === 1) {
        logger.info({ queues: [...queues].sort() }, 'vigia: workers ativos neste processo');
      }
      this.overdueQueues(staleSeconds / 2).then(
        (overdue) => {
          for (const q of overdue) {
            if (!queues.has(q.queue)) {
              logger.warn(q, 'vigia: fila com job vencido e SEM worker neste processo');
              continue;
            }
            this.probeOverdue(q.queue, staleSeconds / 2).then(
              (probe) => {
                if (probe !== null)
                  logger.warn(probe, 'fila com job vencido que o worker não pegou');
              },
              (error: unknown) =>
                logger.warn({ err: error, queue: q.queue }, 'sonda de jobs vencidos falhou'),
            );
          }
        },
        (error: unknown) =>
          logger.warn({ err: error }, 'vigia: consulta das filas vencidas falhou'),
      );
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
      ...((options.pollingIntervalSeconds ?? this.#pollingIntervalSeconds) === undefined
        ? {}
        : {
            pollingIntervalSeconds: (options.pollingIntervalSeconds ??
              this.#pollingIntervalSeconds) as number,
          }),
    };
    await this.#boss.work<T>(queue, workOptions, async (jobs) => {
      for (const job of jobs) await handler({ id: job.id, queue, data: job.data });
    });
  }
}
