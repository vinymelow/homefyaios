/**
 * O que o banco impõe para os rascunhos de e-mail do A9 (M7; migração 0028; G-179; T-721):
 *   INV-009  só-acréscimo: ninguém altera, apaga nem esvazia os rascunhos nem o registro de "colei";
 *   INV-001  só o processo dos agentes grava rascunho; a API só lê e registra o que o DONO fez; o executor não toca;
 *   uma versão por fluxo e um rascunho por pedido; um registro de "colei" por rascunho.
 */
import { uuidv7 } from '@homefy/core';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { expectDenied } from './helpers';
import { createTestDatabase, type TestDatabase } from '../src/testing/harness';

let db: TestDatabase;
beforeAll(async () => {
  db = await createTestDatabase();
});
afterAll(async () => {
  await db.close();
});

const agents = () => db.pool('agents_rw');

async function insert(over: Record<string, unknown> = {}): Promise<string> {
  const id = uuidv7();
  const row = { flow: 'winback', version: 1, request_id: uuidv7(), ...over };
  await agents().query(
    `INSERT INTO retention_drafts (id, flow, version, request_id, flow_name, content, content_hash)
     VALUES ($1, $2, $3, $4, 'Homefy | Winback (EN)', '{"ok":true}'::jsonb, 'h')`,
    [id, row.flow, row.version, row.request_id],
  );
  return id;
}

describe('quem grava e quem lê', () => {
  it('os agentes gravam; a API e o agendador leem; o executor não toca', async () => {
    await insert({ flow: 'welcome_early_access' });
    for (const role of ['api_rw', 'scheduler_rw', 'agents_rw'] as const) {
      const { rows } = await db
        .pool(role)
        .query(`SELECT flow FROM retention_drafts WHERE flow = 'welcome_early_access'`);
      expect(rows).toHaveLength(1);
    }
    await expectDenied(db.pool('executor_rw').query('SELECT 1 FROM retention_drafts'));
    await expectDenied(
      db.pool('api_rw').query(
        `INSERT INTO retention_drafts (id, flow, version, request_id, flow_name, content, content_hash)
         VALUES ($1, 'winback', 50, $2, 'x', '{}'::jsonb, 'h')`,
        [uuidv7(), uuidv7()],
      ),
    );
  });

  it('a API registra o "colei no Klaviyo"; os agentes só leem', async () => {
    const draftId = await insert({ flow: 'abandoned_checkout' });
    await db
      .pool('api_rw')
      .query(`INSERT INTO retention_draft_pastes (id, draft_id) VALUES ($1, $2)`, [
        uuidv7(),
        draftId,
      ]);
    await expectDenied(
      agents().query(`INSERT INTO retention_draft_pastes (id, draft_id) VALUES ($1, $2)`, [
        uuidv7(),
        draftId,
      ]),
    );
  });
});

describe('integridade', () => {
  it('uma versão por fluxo e um rascunho por pedido', async () => {
    const request = uuidv7();
    await insert({ flow: 'post_purchase_review', version: 1, request_id: request });
    await expect(insert({ flow: 'post_purchase_review', version: 1 })).rejects.toThrow(
      /duplicate key/,
    );
    await expect(
      insert({ flow: 'post_purchase_review', version: 2, request_id: request }),
    ).rejects.toThrow(/duplicate key/);
  });

  it('só os quatro fluxos existem (não há SMS nem campanha)', async () => {
    await expect(insert({ flow: 'sms_blast' })).rejects.toThrow(/check constraint/);
  });

  it('um registro de "colei" por rascunho', async () => {
    const draftId = await insert({ flow: 'winback', version: 7 });
    const api = db.pool('api_rw');
    await api.query(`INSERT INTO retention_draft_pastes (id, draft_id) VALUES ($1, $2)`, [
      uuidv7(),
      draftId,
    ]);
    await expect(
      api.query(`INSERT INTO retention_draft_pastes (id, draft_id) VALUES ($1, $2)`, [
        uuidv7(),
        draftId,
      ]),
    ).rejects.toThrow(/duplicate key/);
  });
});

describe('só-acréscimo (INV-009)', () => {
  it('não se altera, não se apaga e não se esvazia', async () => {
    const id = await insert({ flow: 'winback', version: 11 });
    await db
      .pool('api_rw')
      .query(`INSERT INTO retention_draft_pastes (id, draft_id) VALUES ($1, $2)`, [uuidv7(), id]);
    await expect(
      db.admin.query(`UPDATE retention_drafts SET flow_name = 'x' WHERE id = $1`, [id]),
    ).rejects.toThrow();
    await expect(
      db.admin.query(`DELETE FROM retention_drafts WHERE id = $1`, [id]),
    ).rejects.toThrow();
    await expect(db.admin.query(`TRUNCATE retention_drafts CASCADE`)).rejects.toThrow();
    await expect(
      db.admin.query(`UPDATE retention_draft_pastes SET pasted_at = now() WHERE draft_id = $1`, [
        id,
      ]),
    ).rejects.toThrow();
    await expect(
      db.admin.query(`DELETE FROM retention_draft_pastes WHERE draft_id = $1`, [id]),
    ).rejects.toThrow();
  });
});
