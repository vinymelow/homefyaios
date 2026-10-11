/**
 * O que o banco impõe para o executor X1 (M3; ADR-036; migração 0012):
 *   INV-002  o executor muda o status da proposta só por `mark_proposal()` e age só sobre proposta liberada;
 *   INV-003  uma ação nasce `started` e guarda como desfazer; o estado de ANTES de uma escrita é um snapshot imutável;
 *   INV-001  cada papel faz o seu: só o executor grava `pre_write`, só o sincronizador grava `initial` e `nightly`.
 */
import { uuidv7 } from '@homefy/core';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { markProposal } from '../src/ledger';
import { createTestDatabase, type TestDatabase } from '../src/testing/harness';
import {
  addApproval,
  addPolicyDecision,
  dbError,
  expectDenied,
  moveProposal,
  seedProposal,
} from './helpers';

let db: TestDatabase;
beforeAll(async () => {
  db = await createTestDatabase();
});
afterAll(async () => {
  await db.close();
});

const executor = () => db.pool('executor_rw');
const scheduler = () => db.pool('scheduler_rw');

async function newProduct(): Promise<string> {
  const id = uuidv7();
  await db.admin.query(`INSERT INTO products (id, title, stage) VALUES ($1, 'Produto', 'INTAKE')`, [
    id,
  ]);
  return id;
}

const snapshot = (db_: ReturnType<typeof executor>, productId: string, reason: string) =>
  db_.query(
    `INSERT INTO shopify_snapshots (id, product_id, reason, payload, content_hash)
     VALUES ($1, $2, $3, '{"descriptionHtml":""}', 'h')`,
    [uuidv7(), productId, reason],
  );

describe('o snapshot que antecede uma escrita (pre_write) é do executor', () => {
  it('o executor grava `pre_write`; `initial` e `nightly` ele recusa, com a etiqueta do gatilho', async () => {
    const productId = await newProduct();
    await snapshot(executor(), productId, 'pre_write');
    for (const reason of ['initial', 'nightly']) {
      const error = await dbError(snapshot(executor(), productId, reason));
      expect(error.tag).toBe('SNAPSHOT_BAD_REASON');
      expect(error.message).toContain('pre_write');
    }
  });

  it('o sincronizador grava `initial` e `nightly`; `pre_write` ele recusa', async () => {
    const productId = await newProduct();
    await snapshot(scheduler(), productId, 'initial');
    await snapshot(scheduler(), productId, 'nightly');
    const error = await dbError(snapshot(scheduler(), productId, 'pre_write'));
    expect(error.tag).toBe('SNAPSHOT_BAD_REASON');
  });

  it('a API e os agentes não gravam snapshot nenhum', async () => {
    const productId = await newProduct();
    for (const role of ['api_rw', 'agents_rw'] as const) {
      await expectDenied(snapshot(db.pool(role), productId, 'pre_write'));
    }
  });

  it('o snapshot do executor é imutável como os demais (nem ele altera nem apaga)', async () => {
    const productId = await newProduct();
    const id = uuidv7();
    await executor().query(
      `INSERT INTO shopify_snapshots (id, product_id, reason, payload, content_hash)
       VALUES ($1, $2, 'pre_write', '{"descriptionHtml":"<p>antes</p>"}', 'h1')`,
      [id, productId],
    );
    await expectDenied(
      executor().query(`UPDATE shopify_snapshots SET payload = '{}' WHERE id = $1`, [id]),
    );
    await expectDenied(executor().query(`DELETE FROM shopify_snapshots WHERE id = $1`, [id]));
  });
});

describe('o que o executor lê para reavaliar a política', () => {
  it('lê o nível de autonomia, mas não o altera', async () => {
    await executor().query('SELECT action_type, level FROM autonomy_levels');
    await expectDenied(
      executor().query(
        `INSERT INTO autonomy_levels (action_type, level) VALUES ('shopify.publish_page', 4)`,
      ),
    );
    await expectDenied(executor().query(`UPDATE autonomy_levels SET level = 4`));
  });

  it('lê propostas, decisões, aprovações e o kill switch, mas não escreve em nenhuma', async () => {
    for (const table of ['proposals', 'policy_decisions', 'approvals', 'killswitch', 'limits']) {
      await executor().query(`SELECT 1 FROM ${table} LIMIT 1`);
    }
    await expectDenied(executor().query(`UPDATE proposals SET status = 'executing'`));
    await expectDenied(executor().query(`UPDATE killswitch SET level = 0`));
    await expectDenied(executor().query(`UPDATE limits SET value = 0`));
    await expectDenied(
      executor().query(
        `INSERT INTO policy_decisions (id, proposal_id, decision, rule_ids, policy_version, facts)
                        VALUES ($1, $1, 'ALLOW', ARRAY['X'], '1', '{}')`,
        [uuidv7()],
      ),
    );
  });
});

describe('a ação nasce started e só o executor a escreve', () => {
  async function released(): Promise<string> {
    const id = await seedProposal(db.admin, { id: uuidv7() });
    await addPolicyDecision(db.admin, id, 'ALLOW');
    await moveProposal(db.admin, id, ['allowed']);
    return id;
  }

  it('mark_proposal leva a proposta liberada a executing; a ação é inserida started com a chave única', async () => {
    const id = await released();
    expect(await markProposal(executor(), id, 'executing')).toBe('executing');
    const actionId = uuidv7();
    await executor().query(
      `INSERT INTO actions (id, proposal_id, executor, idempotency_key, status, request)
       VALUES ($1, $2, 'X1', $3, 'started', '{"actionType":"shopify.publish_page"}')`,
      [actionId, id, `x1:${id}`],
    );
    // A mesma proposta nunca ganha uma segunda ação, nem a mesma chave se repete (INV-003).
    expect(
      (
        await dbError(
          executor().query(
            `INSERT INTO actions (id, proposal_id, executor, idempotency_key, status, request)
             VALUES ($1, $2, 'X1', $3, 'started', '{}')`,
            [uuidv7(), id, `x1:outra`],
          ),
        )
      ).sqlstate,
    ).toBe('23505');
    // O pedido é imutável; o resto da ação anda: started → succeeded só com o desfazer preenchido.
    const immutable = await dbError(
      executor().query(`UPDATE actions SET request = '{}' WHERE id = $1`, [actionId]),
    );
    expect(immutable.tag).toBe('ACTION_IMMUTABLE');
    const noRollback = await dbError(
      executor().query(`UPDATE actions SET status = 'succeeded' WHERE id = $1`, [actionId]),
    );
    expect(noRollback.sqlstate).toBe('23514');
    await executor().query(
      `UPDATE actions SET status = 'succeeded', finished_at = now(), external_ref = 'gid://shopify/Product/1',
              rollback = '{"kind":"shopify.restore_product","snapshotId":"s1"}' WHERE id = $1`,
      [actionId],
    );
    expect(await markProposal(executor(), id, 'executed')).toBe('executed');
    // Reverter: a ação e a proposta passam a rolled_back, e só por esses caminhos.
    await executor().query(`UPDATE actions SET status = 'rolled_back' WHERE id = $1`, [actionId]);
    expect(await markProposal(executor(), id, 'rolled_back')).toBe('rolled_back');
  });

  it('o executor não executa o que ninguém liberou: pendente, aprovação em espera, negada e vencida', async () => {
    const pending = await seedProposal(db.admin, { id: uuidv7() });
    expect((await dbError(markProposal(executor(), pending, 'executing'))).tag).toBe(
      'PROPOSAL_NOT_RELEASED',
    );

    const waiting = await seedProposal(db.admin, { id: uuidv7() });
    await addPolicyDecision(db.admin, waiting, 'REQUIRE_APPROVAL');
    await moveProposal(db.admin, waiting, ['awaiting_approval']);
    await addApproval(db.admin, waiting, null);
    expect((await dbError(markProposal(executor(), waiting, 'executing'))).tag).toBe(
      'PROPOSAL_NOT_RELEASED',
    );

    const denied = await released();
    await addPolicyDecision(db.admin, denied, 'DENY', 'approval');
    expect((await dbError(markProposal(executor(), denied, 'executing'))).tag).toBe(
      'PROPOSAL_DENIED',
    );

    const stale = await seedProposal(db.admin, { id: uuidv7(), expired: true });
    await addPolicyDecision(db.admin, stale, 'ALLOW');
    await moveProposal(db.admin, stale, ['allowed']);
    expect((await dbError(markProposal(executor(), stale, 'executing'))).tag).toBe(
      'PROPOSAL_EXPIRED',
    );
  });

  it('o kill switch no nível 3 impede o executing', async () => {
    const id = await released();
    await db.admin.query(
      `SELECT * FROM raise_killswitch(3::smallint, 'teste', 'operator', $1, $2)`,
      [uuidv7(), uuidv7()],
    );
    try {
      expect((await dbError(markProposal(executor(), id, 'executing'))).tag).toBe(
        'KILLSWITCH_FROZEN',
      );
    } finally {
      await db.admin.query(
        `SELECT * FROM lower_killswitch(0::smallint, 'fim do teste', 'operator', $1, $2)`,
        [uuidv7(), uuidv7()],
      );
    }
  });

  it('o executor também sobe o kill switch (reduzir risco é permitido), mas não o desce', async () => {
    const result = await executor().query(
      `SELECT * FROM raise_killswitch(1::smallint, 'incidente de teste', 'executor:X1', $1, $2)`,
      [uuidv7(), uuidv7()],
    );
    expect(result.rows[0]).toMatchObject({ out_to: 1, out_changed: true });
    await expectDenied(
      executor().query(`SELECT * FROM lower_killswitch(0::smallint, 'x', 'executor:X1', $1, $2)`, [
        uuidv7(),
        uuidv7(),
      ]),
    );
    await db.admin.query(
      `SELECT * FROM lower_killswitch(0::smallint, 'fim do teste', 'operator', $1, $2)`,
      [uuidv7(), uuidv7()],
    );
  });
});

describe('índices do executor (0012)', () => {
  it('existem os que a varredura e a pergunta "última ação do produto" usam', async () => {
    const { rows } = await db.admin.query<{ indexname: string }>(
      `SELECT indexname FROM pg_indexes WHERE schemaname = 'public'
        AND indexname IN ('proposals_target_product_idx', 'actions_started_idx', 'proposals_released_idx')`,
    );
    expect(rows.map((r) => r.indexname).sort()).toEqual([
      'actions_started_idx',
      'proposals_released_idx',
      'proposals_target_product_idx',
    ]);
  });
});
