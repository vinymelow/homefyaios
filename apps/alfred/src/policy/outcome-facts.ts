/**
 * Os fatos de `product.resolve_outcome` (M12; ADR-054 ponto 6; POL-OUTCOME-001): o cartão de um resultado terminal do fluxo (ASK_OWNER,
 * NEEDS_DATA, KIT_ONLY, THIN_FACTS). O motor os pede quando a proposta chega e de novo quando o dono aprova (§9.4): se a execução já saiu do
 * bloqueio (o dono mandou repetir pelo botão, cancelou, ou ela andou), não há mais o que resolver e a aprovação não vale. Regra de ouro
 * (INV-011): fato que não se consegue provar fica AUSENTE, e a condição que depende dele não vale.
 */
import { ResolveOutcomePayload, ResolveOutcomeTarget } from '@homefy/contracts/proposals';
import type { Queryable } from '@homefy/db';
import type { FactValue } from '@homefy/policy';
import type { FactsDeps, StoredProposal } from './facts';

/** Por que a execução parou, por resultado terminal (`workflow_runs.block_reason`). */
export const OUTCOME_BLOCK_REASON: Readonly<Record<string, string>> = {
  ASK_OWNER: 'decision_ask_owner',
  NEEDS_DATA: 'decision_needs_data',
  KIT_ONLY: 'decision_kit_only',
  THIN_FACTS: 'thin_facts',
};

export async function outcomeFacts(
  db: Queryable,
  proposal: StoredProposal,
  _deps: FactsDeps,
): Promise<Record<string, FactValue>> {
  const facts: Record<string, FactValue> = {};
  const target = ResolveOutcomeTarget.safeParse(proposal.target);
  const payload = ResolveOutcomePayload.safeParse(proposal.payload);
  if (!target.success || !payload.success) return facts;
  const { rows } = await db.query<{
    state: string;
    block_reason: string | null;
    subject_id: string;
  }>(`SELECT state, block_reason, subject_id FROM workflow_runs WHERE id = $1`, [
    target.data.runId,
  ]);
  const run = rows[0];
  if (!run || run.subject_id !== target.data.productId) return facts;
  facts['outcome.open'] =
    run.state === 'blocked' && run.block_reason === OUTCOME_BLOCK_REASON[payload.data.outcome];
  return facts;
}
