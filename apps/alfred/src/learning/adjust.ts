/**
 * "3 Ajustar" no cartão "Aprender isto?" (M11; ADR-049 §3; T-1106): o dono não quer a lição como está e diz o que mudar. A revisão é rejeitada
 * (pelo dono, pelo mesmo motor de políticas do cartão) e o Instrutor é chamado de novo com o ajuste como instrução do dono, na mesma transação
 * (a fila `learning.instruct`). Serve à rota `POST /api/agents/revisions/:id/reject` (com `adjust`) e ao `AJUSTAR <cartão> <texto>` do WhatsApp.
 */
import { uuidv7 } from '@homefy/core';
import type { PoolClient } from '@homefy/db';
import type { JobQueue } from '../lib/queue';
import type { DecideInput, DecideResult, PolicyEngine } from '../policy/engine';
import { LEARNING_QUEUES } from './queues';

export interface AdjustInput {
  shortCode: number;
  revisionId: string;
  text: string;
  via: DecideInput['via'];
}

/** Rejeita a revisão pelo cartão e pede outra ao Instrutor com o ajuste. `queued: false` = sem fila neste processo (só a rejeição valeu). */
export async function adjustRevision(
  tx: PoolClient,
  deps: { engine: PolicyEngine; jobs: JobQueue | null },
  input: AdjustInput,
): Promise<{ decided: DecideResult; queued: boolean }> {
  const decided = await deps.engine.decide(
    {
      shortCode: input.shortCode,
      decision: 'reject',
      note: `Ajustar: ${input.text}`.slice(0, 500),
      via: input.via,
      strong: false,
    },
    tx,
  );
  const { rows } = await tx.query<{
    agent: string;
    feedback_id: string | null;
    approved: unknown;
    request: string | null;
  }>(
    `SELECT r.agent, r.feedback_id, t.input -> 'job' -> 'approved' AS approved, t.input #>> '{job,text}' AS request
       FROM agent_revisions r LEFT JOIN agent_tasks t ON t.id = r.produced_by_task
      WHERE r.id = $1`,
    [input.revisionId],
  );
  const row = rows[0];
  if (!deps.jobs || !row) return { decided, queued: false };
  const job =
    row.feedback_id && row.approved
      ? {
          kind: 'lesson',
          feedbackId: row.feedback_id,
          approved: row.approved,
          adjust: { revisionId: input.revisionId, text: input.text },
          correlationId: uuidv7(),
        }
      : {
          kind: 'change_request',
          requestId: uuidv7(),
          agent: row.agent,
          // O pedido de mudança original, com o ajuste: o Instrutor vê os dois (os dois são do dono).
          text: (row.request ? `${row.request}\n\nAjuste: ${input.text}` : input.text).slice(
            0,
            2_000,
          ),
          channel: input.via,
          correlationId: uuidv7(),
        };
  await deps.jobs.send(LEARNING_QUEUES.instruct, job, { tx });
  return { decided, queued: true };
}
