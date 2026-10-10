/**
 * Todo worker da Alfred nasce aqui (INV-014, IMPLEMENTATION.md §7.3 e §14.3). `defineWorker` lê o kill switch ANTES
 * de cada tarefa e, no nível de congelamento (3 por padrão), não executa nada: o job é adiado em vez de perdido.
 *
 *  - Falhou ao ler o nível? A tarefa NÃO roda (o erro sobe e o pg-boss tenta de novo): o padrão seguro é parar.
 *  - Tarefa em andamento quando o nível sobe termina; as ações externas (executor) reconferem o nível por conta
 *    própria, imediatamente antes de agir.
 *  - Adiar = reenfileirar a mesma carga com atraso. Se o processo cair entre reenfileirar e concluir, o job original
 *    volta e o adiado também existe: os handlers são idempotentes por desenho (chaves de idempotência do §6.2).
 * Uma regra de lint impede registrar worker de outro jeito (`queue.work(...)` só é permitido neste arquivo).
 */
import { getKillswitch, type Pool } from '@homefy/db';
import { noopLogger, type Logger } from './logger';
import type { JobQueue, QueuedJob } from './queue';

export interface DefineWorkerOptions<T extends object> {
  /** Nome do worker, para o log. */
  name: string;
  queue: string;
  jobs: JobQueue;
  /** Qualquer papel serve: todos leem `killswitch`. */
  db: Pool;
  handler: (job: QueuedJob<T>) => Promise<void>;
  logger?: Logger;
  /** A partir deste nível o worker não processa. Padrão: 3. */
  freezeAtLevel?: 1 | 2 | 3;
  /** Quanto adiar um job que chegou durante o congelamento, em segundos. Padrão: 15. */
  deferSeconds?: number;
  /** Quantos jobs buscar por vez. Padrão: 1. */
  concurrency?: number;
  pollingIntervalSeconds?: number;
}

export async function defineWorker<T extends object>(
  options: DefineWorkerOptions<T>,
): Promise<void> {
  const log = options.logger ?? noopLogger;
  const freezeAt = options.freezeAtLevel ?? 3;
  const deferSeconds = options.deferSeconds ?? 15;

  await options.jobs.work<T>(
    options.queue,
    async (job) => {
      const { level } = await getKillswitch(options.db); // se falhar, o erro sobe e a tarefa não roda
      if (level >= freezeAt) {
        log.warn(
          { worker: options.name, queue: options.queue, jobId: job.id, level },
          'kill switch ativo: tarefa adiada, nada foi executado',
        );
        await options.jobs.send(options.queue, job.data, { startAfterSeconds: deferSeconds });
        return;
      }
      await options.handler(job);
    },
    {
      ...(options.concurrency === undefined ? {} : { concurrency: options.concurrency }),
      ...(options.pollingIntervalSeconds === undefined
        ? {}
        : { pollingIntervalSeconds: options.pollingIntervalSeconds }),
    },
  );
}
