/**
 * A proposta e a decisão como estão no banco, em um lugar só para quem LÊ (o motor de políticas, no `alfred-api`, e o executor,
 * que reavalia a política no instante da execução, ADR-036). Só leitura e conversão: nenhuma regra de negócio mora aqui.
 */
import type { Queryable } from '@homefy/db';
import type { Decision, FailedCondition } from '@homefy/policy';
import type { StoredProposal } from './facts';

export interface ProposalSql {
  id: string;
  run_id: string | null;
  proposed_by: string;
  action_type: string;
  target: Record<string, unknown>;
  payload: Record<string, unknown>;
  rationale: string;
  risk: 'low' | 'medium' | 'high';
  money_at_risk_cents: number;
  status: string;
  expires_at: Date;
  created_at: Date;
}

export const toStored = (r: ProposalSql): StoredProposal => ({
  id: r.id,
  runId: r.run_id,
  proposedBy: r.proposed_by,
  actionType: r.action_type,
  target: r.target,
  payload: r.payload,
  rationale: r.rationale,
  risk: r.risk,
  moneyAtRiskCents: r.money_at_risk_cents,
  status: r.status,
  expiresAt: r.expires_at,
  createdAt: r.created_at,
});

export const PROPOSAL_COLUMNS = `p.id, p.run_id, p.proposed_by, p.action_type, p.target, p.payload, p.rationale, p.risk,
       p.money_at_risk_cents, p.status, p.expires_at, p.created_at`;

/** `FailedCondition` como vai para o JSON do banco (sem `undefined`). */
export const failedJson = (failed: readonly FailedCondition[] | undefined): unknown[] =>
  (failed ?? []).map((c) => ({
    fact: c.fact,
    op: c.op,
    expected: c.expected ?? null,
    observed: c.observed ?? null,
  }));

/** O caminho inverso: a decisão gravada de volta no formato do motor (só o que `judgeApproval` lê). */
export const failedFromJson = (value: unknown): FailedCondition[] =>
  (Array.isArray(value) ? value : []).map((c: Record<string, unknown>) => ({
    fact: String(c.fact),
    op: c.op as FailedCondition['op'],
    expected: (c.expected ?? undefined) as FailedCondition['expected'],
    observed: (c.observed ?? undefined) as FailedCondition['observed'],
  }));

/** A decisão que o dono viu no cartão: a do pedido. */
export async function requestDecision(db: Queryable, proposalId: string): Promise<Decision | null> {
  const { rows } = await db.query<{
    decision: Decision['decision'];
    rule_ids: string[];
    reason: string;
    facts: Decision['facts'];
    failed: unknown;
  }>(
    `SELECT decision, rule_ids, reason, facts, failed FROM policy_decisions
      WHERE proposal_id = $1 AND moment = 'request'`,
    [proposalId],
  );
  const r = rows[0];
  if (!r) return null;
  const failed = failedFromJson(r.failed);
  return {
    decision: r.decision,
    ruleIds: r.rule_ids,
    reason: r.reason,
    facts: r.facts,
    ...(failed.length > 0 ? { failed } : {}),
  };
}
