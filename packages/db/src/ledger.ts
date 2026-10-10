/**
 * Funções do banco que são o único caminho de escrita em eventos e no kill switch.
 * Cada chamada acontece na transação de quem chama: a mudança de domínio e o evento commitam juntos.
 */
import { uuidv7 } from '@homefy/core';
import type { Queryable } from './client';

export interface AppendEventInput {
  id: string;
  type: string;
  subjectType: string;
  subjectId: string;
  actor: string;
  correlationId: string;
  causationId?: string | null;
  idempotencyKey?: string | null;
  payload: unknown;
  schemaVersion?: number;
}

export interface AppendEventResult {
  seq: number;
  /** `false` quando a chave de idempotência já existia: devolve o evento original. */
  inserted: boolean;
}

export async function appendEvent(db: Queryable, e: AppendEventInput): Promise<AppendEventResult> {
  const { rows } = await db.query<AppendEventResult>(
    `SELECT out_seq AS seq, out_inserted AS inserted
       FROM append_event($1::uuid, $2, $3, $4, $5, $6::uuid, $7::uuid, $8, $9::jsonb, $10::smallint)`,
    [
      e.id,
      e.type,
      e.subjectType,
      e.subjectId,
      e.actor,
      e.correlationId,
      e.causationId ?? null,
      e.idempotencyKey ?? null,
      JSON.stringify(e.payload),
      e.schemaVersion ?? 1,
    ],
  );
  return rows[0] as AppendEventResult;
}

export interface KillswitchState {
  level: 0 | 1 | 2 | 3;
  changedAt: Date;
  changedBy: string;
  reason: string | null;
}

export async function getKillswitch(db: Queryable): Promise<KillswitchState> {
  const { rows } = await db.query<{
    level: 0 | 1 | 2 | 3;
    changed_at: Date;
    changed_by: string;
    reason: string | null;
  }>('SELECT level, changed_at, changed_by, reason FROM killswitch WHERE id = 1');
  const row = rows[0] as NonNullable<(typeof rows)[number]>;
  return {
    level: row.level,
    changedAt: row.changed_at,
    changedBy: row.changed_by,
    reason: row.reason,
  };
}

export interface KillswitchChange {
  level: number;
  reason: string;
  /** Quem muda: 'operator', 'system' ou 'executor:X2'. Precisa ser compatível com o papel que chama. */
  actor: string;
  correlationId?: string;
  /**
   * Só vale ao DESCER: o nível que quem decide viu. Se o atual for outro, o banco recusa com
   * `KILLSWITCH_LEVEL_CHANGED` (nada muda) em vez de limpar uma parada que a pessoa nunca viu (INV-011).
   */
  expectedLevel?: number;
}

export interface KillswitchChangeResult {
  from: number;
  to: number;
  changed: boolean;
}

async function callKillswitch(
  fn: 'raise_killswitch' | 'lower_killswitch',
  db: Queryable,
  c: KillswitchChange,
): Promise<KillswitchChangeResult> {
  const common = [c.level, c.reason, c.actor, uuidv7(), c.correlationId ?? uuidv7()];
  const { rows } =
    fn === 'lower_killswitch'
      ? await db.query<KillswitchChangeResult>(
          `SELECT out_from AS "from", out_to AS "to", out_changed AS changed
             FROM lower_killswitch($1::smallint, $2, $3, $4::uuid, $5::uuid, $6::smallint)`,
          [...common, c.expectedLevel ?? null],
        )
      : await db.query<KillswitchChangeResult>(
          `SELECT out_from AS "from", out_to AS "to", out_changed AS changed
             FROM raise_killswitch($1::smallint, $2, $3, $4::uuid, $5::uuid)`,
          common,
        );
  return rows[0] as KillswitchChangeResult;
}

/** Só sobe. Nível igual ou menor que o atual não faz nada (`changed: false`). Reduz risco: liberado a quem não usa LLM. */
export const raiseKillswitch = (db: Queryable, c: KillswitchChange) =>
  callKillswitch('raise_killswitch', db, c);

/** Só desce. Exclusivo da api; a rota exige passkey recente. */
export const lowerKillswitch = (db: Queryable, c: KillswitchChange) =>
  callKillswitch('lower_killswitch', db, c);

export type ProposalStatus =
  | 'pending_policy'
  | 'allowed'
  | 'awaiting_approval'
  | 'approved'
  | 'denied'
  | 'rejected'
  | 'expired'
  | 'executing'
  | 'executed'
  | 'failed'
  | 'rolled_back';

/** Único caminho do executor para mudar o status de uma proposta (INV-002). */
export async function markProposal(
  db: Queryable,
  proposalId: string,
  to: ProposalStatus,
): Promise<ProposalStatus> {
  const { rows } = await db.query<{ status: ProposalStatus }>(
    'SELECT mark_proposal($1::uuid, $2::proposal_status) AS status',
    [proposalId, to],
  );
  return (rows[0] as { status: ProposalStatus }).status;
}
