/**
 * A escolha do dono no cartão dos concorrentes (migração 0018; ADR-044 §5, D-20): `approvals.selection` guarda os números marcados,
 * só numa aprovação, como lista de 1 a 8, e aprovar é definitivo (a escolha não muda depois, INV-009).
 */
import { uuidv7 } from '@homefy/core';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { createTestDatabase, type TestDatabase } from '../src/testing/harness';
import { dbError, seedProposal } from './helpers';

let db: TestDatabase;
beforeAll(async () => {
  db = await createTestDatabase();
});
afterAll(async () => {
  await db.close();
});

async function openApproval(): Promise<string> {
  const proposalId = await seedProposal(db.pool('api_rw'), { id: uuidv7() });
  const id = uuidv7();
  await db
    .pool('api_rw')
    .query(
      `INSERT INTO approvals (id, proposal_id, expires_at) VALUES ($1, $2, now() + interval '1 day')`,
      [id, proposalId],
    );
  return id;
}

const decide = (id: string, decision: string, selection: unknown) =>
  db
    .pool('api_rw')
    .query(
      `UPDATE approvals SET decision = $2, decided_at = now(), decided_via = 'jarvis', selection = $3::jsonb WHERE id = $1`,
      [id, decision, selection === null ? null : JSON.stringify(selection)],
    );

describe('approvals.selection', () => {
  it('a aprovação guarda os números marcados, e eles não mudam depois', async () => {
    const id = await openApproval();
    await decide(id, 'approve', [1, 3]);
    const { rows } = await db.admin.query(`SELECT selection FROM approvals WHERE id = $1`, [id]);
    expect(rows[0]?.selection).toEqual([1, 3]);
    const again = await dbError(decide(id, 'approve', [2]));
    expect(again.message).toContain('APPROVAL_FINAL');
  });

  it('só a aprovação tem escolha: rejeitar ou adiar com escolha é recusado (CHECK)', async () => {
    for (const decision of ['reject', 'defer']) {
      const id = await openApproval();
      expect((await dbError(decide(id, decision, [1]))).sqlstate, decision).toBe('23514');
    }
  });

  it('a escolha é uma lista de 1 a 8 (vazia, grande demais ou não-lista é recusada)', async () => {
    for (const bad of [[], [1, 2, 3, 4, 5, 6, 7, 8, 9], { a: 1 }, 3]) {
      const id = await openApproval();
      expect((await dbError(decide(id, 'approve', bad))).sqlstate, JSON.stringify(bad)).toBe(
        '23514',
      );
    }
  });

  it('sem escolha (`NULL`) a aprovação vale para todos os listados', async () => {
    const id = await openApproval();
    await decide(id, 'approve', null);
    const { rows } = await db.admin.query(`SELECT selection FROM approvals WHERE id = $1`, [id]);
    expect(rows[0]?.selection).toBeNull();
  });
});
