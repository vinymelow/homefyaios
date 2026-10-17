/**
 * O worker da fila `creatives.advance` (alfred-scheduler; INV-014; M5-g): nasce de `defineWorker`, então com o kill switch no nível 3
 * nenhum vídeo é checado nem auditado (o job fica adiado, não perdido). Dois tipos de aviso chegam à mesma fila:
 *
 *   - um EVENTO do Ledger que o despachante entrega (`creative.ready`: o X5 guardou o vídeo; `agent.task.finished`: o Auditor
 *     terminou uma tarefa). O evento só diz ONDE olhar: o worker acha o vídeo e o motor relê o estado e decide;
 *   - `{ creativeId }`, da varredura de segurança (`CreativeSweeper`): um aviso que se perdeu.
 *
 * O `agent.task.finished` de qualquer outro agente não é de vídeo e passa sem efeito.
 */
import type { Pool } from '@homefy/db';
import { z } from 'zod';
import { loadEvent, type EventJob } from '../ledger/event-job';
import { noopLogger, type Logger } from '../lib/logger';
import type { JobQueue } from '../lib/queue';
import { defineWorker } from '../lib/worker';
import type { CreativeJudge } from './judge';
import { CREATIVE_QUEUES } from './queues';

const Direct = z.strictObject({ creativeId: z.uuid() });
const TaskFinished = z.looseObject({ taskId: z.uuid() });

export interface CreativeJudgeWorkerOptions {
  jobs: JobQueue;
  /** Pool do `scheduler_rw`: lê o kill switch, os eventos e as tarefas. */
  db: Pool;
  judge: CreativeJudge;
  logger?: Logger;
  /** De quanto em quanto tempo olhar a fila quando está vazia, em segundos. Os testes encurtam. */
  pollingIntervalSeconds?: number;
}

/** O vídeo de um aviso, ou `null` se o aviso não é sobre um vídeo. */
export async function creativeOfJob(db: Pool, data: unknown): Promise<string | null> {
  const direct = Direct.safeParse(data);
  if (direct.success) return direct.data.creativeId;
  const event = await loadEvent(db, (data as EventJob).eventId);
  if (event.type === 'creative.ready') return event.subject_id;
  if (event.type === 'agent.task.finished') {
    const finished = TaskFinished.safeParse(event.payload);
    if (!finished.success) return null;
    // Só a tarefa do A5 sobre um vídeo (sem passo de playbook) carrega o id dele no job gravado.
    const { rows } = await db.query<{ creative_id: string | null }>(
      `SELECT input #>> '{job,creativeId}' AS creative_id
         FROM agent_tasks WHERE id = $1 AND agent = 'A5' AND step_id IS NULL`,
      [finished.data.taskId],
    );
    return rows[0]?.creative_id ?? null;
  }
  return null;
}

export async function registerCreativeJudgeWorker(
  options: CreativeJudgeWorkerOptions,
): Promise<void> {
  const log = options.logger ?? noopLogger;
  await defineWorker<EventJob | { creativeId: string }>({
    name: 'creatives-judge',
    queue: CREATIVE_QUEUES.advance,
    jobs: options.jobs,
    db: options.db,
    logger: log,
    ...(options.pollingIntervalSeconds === undefined
      ? {}
      : { pollingIntervalSeconds: options.pollingIntervalSeconds }),
    handler: async (job) => {
      const creativeId = await creativeOfJob(options.db, job.data);
      if (!creativeId) return;
      const cause = 'eventId' in job.data ? job.data.eventId : undefined;
      const result = await options.judge.advance(creativeId, cause);
      log.info({ jobId: job.id, creativeId, result }, 'motor de criativos andou o vídeo');
    },
  });
}
