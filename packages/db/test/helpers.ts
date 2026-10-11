import { uuidv7 } from '@homefy/core';
import { expect } from 'vitest';
import { appendEvent, type AppendEventInput } from '../src/ledger';
import { parseDbError, type ParsedDbError } from '../src/errors';
import type { Pool, Queryable } from '../src/client';

/** Um evento válido; cada teste sobrescreve o que quer provar. */
export const newEvent = (over: Partial<AppendEventInput> = {}): AppendEventInput => ({
  id: uuidv7(),
  type: 'health.degraded',
  subjectType: 'component',
  subjectId: 'shopify',
  actor: 'system',
  correlationId: uuidv7(),
  payload: { component: 'shopify', detail: 'teste' },
  ...over,
});

/** Espera que a operação falhe no banco e devolve o erro interpretado (SQLSTATE e etiqueta). */
export async function dbError(operation: Promise<unknown>): Promise<ParsedDbError> {
  try {
    await operation;
  } catch (e) {
    return parseDbError(e);
  }
  throw new Error('esperava um erro do banco, mas a operação foi aceita');
}

/** Atalho: a operação deve ser negada por falta de privilégio (42501). */
export async function expectDenied(operation: Promise<unknown>): Promise<void> {
  expect((await dbError(operation)).sqlstate).toBe('42501');
}

export interface SeedProposal {
  id: string;
  proposedBy?: string;
  actionType?: string;
  /** Semeia uma proposta que já venceu (created_at e expires_at no passado). */
  expired?: boolean;
}

/** Cria uma proposta pelo caminho legítimo (como o papel que está em `db`). */
export async function seedProposal(
  db: Queryable,
  over: SeedProposal = { id: uuidv7() },
): Promise<string> {
  await db.query(
    `INSERT INTO proposals (id, proposed_by, action_type, target, payload, rationale, risk,
                            money_at_risk_cents, created_at, expires_at)
     VALUES ($1, $2, $3, '{"product":"p1"}', '{"x":1}', 'porque sim', 'low', 0,
             now() - CASE WHEN $4::boolean THEN interval '2 hours' ELSE interval '0' END,
             now() + CASE WHEN $4::boolean THEN interval '-1 hour' ELSE interval '1 hour' END)`,
    [
      over.id,
      over.proposedBy ?? 'operator',
      over.actionType ?? 'shopify.publish_page',
      over.expired ?? false,
    ],
  );
  return over.id;
}

/** Leva uma proposta a um status, passando só por transições válidas (como o sistema faria). */
export async function moveProposal(db: Queryable, id: string, path: string[]): Promise<void> {
  for (const status of path) {
    await db.query(`UPDATE proposals SET status = $2::proposal_status WHERE id = $1`, [id, status]);
  }
}

/** Uma decisão da política. `moment` é quando ela rodou: no pedido (padrão) ou na reavaliação da aprovação (migração 0009). */
export async function addPolicyDecision(
  db: Queryable,
  proposalId: string,
  decision: 'ALLOW' | 'REQUIRE_APPROVAL' | 'DENY',
  moment: 'request' | 'approval' = 'request',
): Promise<void> {
  await db.query(
    `INSERT INTO policy_decisions (id, proposal_id, decision, rule_ids, policy_version, facts, moment)
     VALUES ($1, $2, $3, ARRAY['POL-TEST-001'], '1.0.0', '{"killswitch":0}', $4)`,
    [uuidv7(), proposalId, decision, moment],
  );
}

export async function addApproval(
  db: Queryable,
  proposalId: string,
  decision: 'approve' | 'reject' | 'defer' | null,
) {
  await db.query(
    `INSERT INTO approvals (id, proposal_id, expires_at, decision, decided_at, decided_via)
     VALUES ($1, $2, now() + interval '4 hours', $3::text,
             CASE WHEN $3::text IS NULL THEN NULL ELSE now() END,
             CASE WHEN $3::text IS NULL THEN NULL ELSE 'jarvis' END)`,
    [uuidv7(), proposalId, decision],
  );
}

export async function count(db: Pool | Queryable, table: string, where = 'true'): Promise<number> {
  const { rows } = await db.query<{ n: number }>(
    `SELECT count(*)::int AS n FROM ${table} WHERE ${where}`,
  );
  return rows[0]?.n ?? 0;
}

export { appendEvent };
