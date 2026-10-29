/**
 * Grava uma proposta criada pelo sistema (origem `system`, sem tarefa de agente) e o evento `proposal.created` que acorda o motor de
 * políticas, na mesma transação de quem a pede. É o que o passo `proposal` do orquestrador e o motor `creatives.produce` (uma
 * proposta por vídeo) têm em comum: o contrato de cada ação (`@homefy/contracts/proposals`) já foi conferido por quem chama.
 */
import type { Risk } from '@homefy/contracts';
import type { Queryable } from '@homefy/db';
import { emit } from '../ledger/emit';

export interface SystemProposal {
  id: string;
  /** A execução a que a proposta pertence; `null` quando a proposta não nasce de um fluxo (ex.: o cartão do corte do teste, M12). */
  runId: string | null;
  actionType: string;
  target: unknown;
  payload: unknown;
  /** O porquê, em português (aparece no cartão). */
  rationale: string;
  risk: Risk;
  moneyAtRiskCents: number;
  /** Quanto a proposta espera por política, aprovação e execução. */
  ttlSeconds: number;
  correlationId: string;
  causationId: string | null;
}

export async function insertSystemProposal(tx: Queryable, p: SystemProposal): Promise<void> {
  await tx.query(
    `INSERT INTO proposals
       (id, run_id, agent_task_id, proposed_by, action_type, target, payload, rationale, risk,
        money_at_risk_cents, expires_at)
     VALUES ($1, $2, NULL, 'system', $3, $4::jsonb, $5::jsonb, $6, $7, $8,
             now() + make_interval(secs => $9))`,
    [
      p.id,
      p.runId,
      p.actionType,
      JSON.stringify(p.target),
      JSON.stringify(p.payload),
      p.rationale,
      p.risk,
      p.moneyAtRiskCents,
      p.ttlSeconds,
    ],
  );
  await emit(tx, {
    type: 'proposal.created',
    subject: { type: 'proposal', id: p.id },
    actor: 'system',
    payload: { proposalId: p.id, actionType: p.actionType, risk: p.risk },
    correlationId: p.correlationId,
    causationId: p.causationId,
  });
}
