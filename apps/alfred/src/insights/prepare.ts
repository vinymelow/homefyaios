/**
 * O primeiro passo da retro semanal (M7; T-712; G-177), no agendador: calcula a semana e a anterior com o motor da margem e entrega ao A8.
 * Faltou dado (taxa do dono, custo ou frete de um item vendido), a retro NÃO roda e o dono vê o motivo no feed (`health.degraded`): nenhum
 * número é inventado e nenhum modelo é chamado (INV-011). Repetir a janela não duplica nada.
 */
import { uuidv7 } from '@homefy/core';
import { withTransaction, type Pool } from '@homefy/db';
import { emit } from '../ledger/emit';
import { noopLogger, type Logger } from '../lib/logger';
import type { JobQueue } from '../lib/queue';
import { INSIGHT_QUEUES, InsightWeeklyJob, type InsightRetroJob } from './queues';
import { readWeekMargin, retroWindow } from './week-data';

export type PrepareOutcome = 'queued' | 'missing_data' | 'already_queued' | 'malformed';

export async function prepareWeeklyRetro(
  deps: { pool: Pool; jobs: JobQueue; timeZone: string; logger?: Logger },
  data: unknown,
): Promise<PrepareOutcome> {
  const log = deps.logger ?? noopLogger;
  const parsed = InsightWeeklyJob.safeParse(data);
  if (!parsed.success) {
    log.error('ocorrência da retro semanal malformada descartada');
    return 'malformed';
  }
  const window = retroWindow(new Date(parsed.data.dueAt), deps.timeZone);
  const [current, previous] = await Promise.all([
    readWeekMargin(deps.pool, window),
    readWeekMargin(deps.pool, retroWindow(new Date(parsed.data.dueAt), deps.timeZone, 1)),
  ]);

  if (current.status !== 'ok') {
    const missing = current.missing.slice(0, 5).join(', ');
    await withTransaction(deps.pool, (tx) =>
      emit(tx, {
        type: 'health.degraded',
        subject: { type: 'component', id: 'insights' },
        actor: 'system',
        payload: {
          component: 'insights',
          detail: `A retro da semana até ${window.to} não rodou: falta ${missing}`.slice(0, 500),
        },
        idempotencyKey: `insight-retro-missing:${window.windowKey}`,
      }),
    );
    log.warn(
      { janela: window.windowKey, falta: current.missing },
      'retro semanal sem dado: não rodou',
    );
    return 'missing_data';
  }

  const job: InsightRetroJob = {
    correlationId: uuidv7(),
    round: {
      windowKey: window.windowKey,
      from: window.from,
      to: window.to,
      periodFromUtc: window.start.toISOString(),
      periodToUtc: window.end.toISOString(),
      timezone: deps.timeZone,
      current,
      baseline: previous.status === 'ok' ? previous : null,
    },
  };
  const id = await deps.jobs.send(INSIGHT_QUEUES.retro, job, { singletonKey: window.windowKey });
  return id === null ? 'already_queued' : 'queued';
}
