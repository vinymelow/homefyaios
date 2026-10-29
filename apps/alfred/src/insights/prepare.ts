/**
 * O primeiro passo da retro semanal (M7; T-712; G-177), no agendador: calcula a semana e a anterior com o motor da margem e entrega ao A8.
 * Faltou dado (taxa do dono, custo ou frete de um item vendido), a retro NÃO roda e o dono vê o motivo no feed (`health.degraded`): nenhum
 * número é inventado e nenhum modelo é chamado (INV-011). Repetir a janela não duplica nada.
 */
import { uuidv7 } from '@homefy/core';
import { withTransaction, type Pool, type Queryable } from '@homefy/db';
import { emit } from '../ledger/emit';
import { noopLogger, type Logger } from '../lib/logger';
import type { JobQueue } from '../lib/queue';
import { INSIGHT_QUEUES, InsightWeeklyJob, type InsightRetroJob } from './queues';
import type { QualityInput } from './round';
import { readWeekMargin, retroWindow, type RetroWindow } from './week-data';

export type PrepareOutcome = 'queued' | 'missing_data' | 'already_queued' | 'malformed';

/**
 * A entrada de "certo de primeira" do A8 (M12; ADR-055 §3): os agentes cuja média de "Ajustar" por entrega passou da meta na semana e as lições
 * que o dono aplicou nela. Só leitura (o agendador é `scheduler_rw`); números inteiros (a média em milésimos, nunca ponto flutuante).
 */
async function readQuality(
  db: Queryable,
  window: RetroWindow,
  targetAdjustRounds: number,
): Promise<QualityInput> {
  const start = window.start.toISOString();
  const end = window.end.toISOString();
  const { rows } = await db.query<{
    agent: string;
    department: string;
    adjustments: string;
    lines: string;
  }>(
    `SELECT agent, department, count(*)::text AS adjustments, count(DISTINCT line)::text AS lines
       FROM delivery_adjustments
      WHERE agent IS NOT NULL AND created_at >= $1 AND created_at < $2
      GROUP BY agent, department`,
    [start, end],
  );
  const targetMilli = Math.round(targetAdjustRounds * 1000);
  const agentsAboveTarget = rows
    .map((r) => {
      const adjustments = Number(r.adjustments);
      const lines = Math.max(1, Number(r.lines));
      return {
        agent: r.agent,
        department: r.department,
        adjustments,
        avgAdjustRoundsMilli: Math.round((adjustments * 1000) / lines),
      };
    })
    .filter((a) => a.avgAdjustRoundsMilli > targetMilli)
    .sort((a, b) => b.avgAdjustRoundsMilli - a.avgAdjustRoundsMilli)
    .slice(0, 20);
  const applied = await db.query<{ n: string }>(
    `SELECT count(*)::text AS n FROM agent_revision_decisions
      WHERE decision = 'applied' AND decided_at >= $1 AND decided_at < $2`,
    [start, end],
  );
  return {
    targetAdjustRounds,
    agentsAboveTarget,
    lessonsAppliedSince: Number(applied.rows[0]?.n ?? 0),
  };
}

export async function prepareWeeklyRetro(
  deps: {
    pool: Pool;
    jobs: JobQueue;
    timeZone: string;
    logger?: Logger;
    /** A meta de "certo de primeira" (`quality.target_adjust_rounds`; ADR-055 §3). */
    targetAdjustRounds?: number;
  },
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

  const quality = await readQuality(deps.pool, window, deps.targetAdjustRounds ?? 0);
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
      quality,
    },
  };
  const id = await deps.jobs.send(INSIGHT_QUEUES.retro, job, { singletonKey: window.windowKey });
  return id === null ? 'already_queued' : 'queued';
}
