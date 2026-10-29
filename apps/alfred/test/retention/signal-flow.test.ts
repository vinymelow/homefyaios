/**
 * Os sinais da loja e a resposta pré-venda com Postgres de verdade (M12; ADR-055 §6; T-1211). Prova, com dados reais:
 *   - a fonte (falsa ou webhook) grava o sinal: `store.signal.received` + a linha em `store_signals`, sem PII;
 *   - um sinal `presale_question` vira UM rascunho de resposta (A9 falso, determinístico), com `retention.reply.drafted` e o cartão
 *     `retention.send_reply` esperando o dono;
 *   - NADA sai sem a aprovação: o executor recusa antes de aprovar;
 *   - aprovado, o executor envia em modo FALSO: a linha em `retention_reply_sends`, o `retention.reply.sent` e o `rollback_ref` (INV-003).
 */
import { uuidv7 } from '@homefy/core';
import { createTestDatabase, type TestDatabase } from '@homefy/db/testing';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { recordStoreSignal } from '../../src/retention/signals';
import { handleStoreSignal } from '../../src/retention/signal-watcher';
import { RetentionReplyExecutor } from '../../src/executors/retention-reply';
import { captureLogger } from '../helpers';

let db: TestDatabase;
beforeEach(async () => {
  db = await createTestDatabase();
});
afterEach(async () => {
  await db.close();
});

const log = captureLogger();

const events = (
  type: string,
): Promise<{ subject_id: string; payload: Record<string, unknown> }[]> =>
  db.admin
    .query<{ subject_id: string; payload: Record<string, unknown> }>(
      `SELECT subject_id, payload FROM events WHERE type = $1 ORDER BY seq`,
      [type],
    )
    .then((r) => r.rows);

const count = (table: string): Promise<number> =>
  db.admin
    .query<{ n: string }>(`SELECT count(*)::text AS n FROM ${table}`)
    .then((r) => Number(r.rows[0]!.n));

/** Grava um sinal como a fonte falsa faria (pela API). Devolve o id. */
async function fakeSignal(kind: string, payload: Record<string, unknown>): Promise<string> {
  const api = db.pool('api_rw');
  const result = await recordStoreSignal(api, {
    kind: kind as never,
    source: 'helpdesk',
    subjectRef: 'h:abc',
    payload,
  });
  return result.signalId;
}

/** O evento `store.signal.received` de um sinal, como o despachante o entregaria ao vigia. */
function signalEvent(signalId: string, kind: string): Parameters<typeof handleStoreSignal>[1] {
  return {
    id: uuidv7(),
    type: 'store.signal.received',
    subject_type: 'store_signal',
    subject_id: signalId,
    actor: 'system',
    payload: { signalId, kind },
    correlation_id: uuidv7(),
  };
}

describe('sinais da loja → resposta pré-venda (fake)', () => {
  it('grava o sinal sem PII e emite o evento', async () => {
    const id = await fakeSignal('newsletter_signup', {});
    expect(await count('store_signals')).toBe(1);
    const evs = await events('store.signal.received');
    expect(evs).toHaveLength(1);
    expect(evs[0]!.payload).toMatchObject({
      signalId: id,
      kind: 'newsletter_signup',
      source: 'helpdesk',
    });
  });

  it('uma dúvida pré-venda vira UM rascunho + o cartão; repetir não duplica', async () => {
    const signalId = await fakeSignal('presale_question', { question: 'Does it fit a king bed?' });
    const scheduler = db.pool('scheduler_rw');
    const deps = { pool: scheduler, cardTtlHours: 72, logger: log };

    expect(await handleStoreSignal(deps, signalEvent(signalId, 'presale_question'))).toBe(true);
    expect(await count('retention_reply_drafts')).toBe(1);
    const drafted = await events('retention.reply.drafted');
    expect(drafted).toHaveLength(1);
    // O cartão de aprovação nasceu.
    const { rows: proposals } = await db.admin.query<{ id: string; status: string }>(
      `SELECT id, status FROM proposals WHERE action_type = 'retention.send_reply'`,
    );
    expect(proposals).toHaveLength(1);

    // Repetir o mesmo sinal não escreve outro rascunho (idempotente).
    expect(await handleStoreSignal(deps, signalEvent(signalId, 'presale_question'))).toBe(false);
    expect(await count('retention_reply_drafts')).toBe(1);
  });

  it('nada sai sem a aprovação; aprovado, o executor envia em modo falso com o evento e o rollback_ref', async () => {
    const signalId = await fakeSignal('presale_question', { question: 'Is assembly required?' });
    const scheduler = db.pool('scheduler_rw');
    await handleStoreSignal(
      { pool: scheduler, cardTtlHours: 72, logger: log },
      signalEvent(signalId, 'presale_question'),
    );
    const { rows } = await db.admin.query<{ id: string }>(
      `SELECT id FROM proposals WHERE action_type = 'retention.send_reply'`,
    );
    const proposalId = rows[0]!.id;

    const executor = new RetentionReplyExecutor({ pool: db.pool('executor_rw'), logger: log });
    // Sem aprovação: não envia.
    expect(await executor.run(proposalId, null)).toEqual({ outcome: 'not_approved' });
    expect(await count('retention_reply_sends')).toBe(0);
    expect(await events('retention.reply.sent')).toEqual([]);

    // O dono aprova (a proposta vira `approved` e ganha a aprovação): os gatilhos de transição desligados na transação, o estado final é o que importa.
    const client = await db.admin.connect();
    try {
      await client.query('BEGIN');
      await client.query(`SET LOCAL session_replication_role = 'replica'`);
      await client.query(`UPDATE proposals SET status = 'approved' WHERE id = $1`, [proposalId]);
      await client.query(
        `INSERT INTO approvals (id, proposal_id, expires_at, decision, decided_at, decided_via)
         VALUES ($1, $2, now() + interval '7 days', 'approve', now(), 'jarvis')`,
        [uuidv7(), proposalId],
      );
      await client.query('COMMIT');
    } finally {
      client.release();
    }

    expect(await executor.run(proposalId, null)).toEqual({ outcome: 'sent_fake' });
    expect(await count('retention_reply_sends')).toBe(1);
    const sent = await events('retention.reply.sent');
    expect(sent).toHaveLength(1);
    expect(sent[0]!.payload).toMatchObject({ signalId });
    expect(String(sent[0]!.payload.rollbackRef)).toMatch(/^fake:helpdesk:reply:/);

    // Repetir o executor não envia de novo.
    expect(await executor.run(proposalId, null)).toEqual({ outcome: 'already_sent' });
    expect(await count('retention_reply_sends')).toBe(1);
  });
});
