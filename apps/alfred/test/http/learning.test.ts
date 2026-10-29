/**
 * `POST /api/feedback` (M11; ADR-049 §1; T-1105): "Reportar falha". Exige sessão e `Idempotency-Key`; valida `OwnerFeedback`; grava a queixa
 * (só-acréscimo), o `feedback.reported` do dono no Ledger (INV-009) e pede a versão seguinte ao agente dono, pelo mesmo caminho do pedido
 * daquela entrega (o rascunho de e-mail vai à fila do A9). Quando refazer agora não cabe, a queixa fica e a resposta diz por quê.
 */
import { FeedbackAccepted } from '@homefy/contracts/learning';
import { uuidv7 } from '@homefy/core';
import { installQueueSchema } from '@homefy/db';
import { createTestDatabase, type TestDatabase } from '@homefy/db/testing';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { PgBossQueue } from '../../src/lib/queue';
import { RETENTION_QUEUES, RetentionDraftJob } from '../../src/retention/queues';
import { SoftwareAuthenticator } from '../auth/authenticator';
import { apiPost, registerFirstPasskey } from '../auth/flows';
import { createTestApp, type TestApp } from './app';

let db: TestDatabase;
let queue: PgBossQueue;
let t: TestApp;
let cookie: string;

const jobs = async (): Promise<{ data: unknown }[]> =>
  (
    await db.admin.query(`SELECT data FROM pgboss.job WHERE name = $1 ORDER BY created_on`, [
      RETENTION_QUEUES.draft,
    ])
  ).rows;

beforeAll(async () => {
  db = await createTestDatabase();
  await installQueueSchema(db.admin, {
    queues: [{ name: RETENTION_QUEUES.draft, policy: 'short' }],
  });
  queue = new PgBossQueue({ pool: db.pool('api_rw') });
  await queue.start();
  t = await createTestApp({ db, extra: { jobs: queue } });
  const phone = new SoftwareAuthenticator({
    rpId: t.config.webauthn.rpId,
    origin: t.config.jarvisOrigin,
  });
  cookie = (await registerFirstPasskey(t, phone)).cookie;
});
afterAll(async () => {
  await t.close();
  await queue.stop();
  await db.close();
});

/** Um rascunho de e-mail do A9, com a tarefa que o produziu (a queixa descobre o agente por ela). */
async function seedDraft(): Promise<string> {
  const task = uuidv7();
  await db.admin.query(
    `INSERT INTO agent_tasks (id, agent, model, prompt_version, input, status, finished_at)
     VALUES ($1, 'A9', 'sonnet', 'h', '{}'::jsonb, 'succeeded', now())`,
    [task],
  );
  const id = uuidv7();
  await db.admin.query(
    `INSERT INTO retention_drafts (id, flow, version, request_id, flow_name, offer_id, content, content_hash, produced_by_task)
     VALUES ($1, 'winback', 1, $2, 'Homefy | Winback', NULL, '{}'::jsonb, 'h', $3)`,
    [id, uuidv7(), task],
  );
  return id;
}

/** Uma página (artefato `html`) de um produto já publicado: refazer agora não cabe. */
async function seedPublishedPage(): Promise<{ productId: string; artifactId: string }> {
  const productId = uuidv7();
  await db.admin.query(`INSERT INTO products (id, title, stage) VALUES ($1, 'Rack', 'PUBLISHED')`, [
    productId,
  ]);
  const task = uuidv7();
  await db.admin.query(
    `INSERT INTO agent_tasks (id, product_id, agent, model, prompt_version, input, status, finished_at)
     VALUES ($1, $2, 'A4', 'sonnet', 'h', '{}'::jsonb, 'succeeded', now())`,
    [task, productId],
  );
  const artifactId = uuidv7();
  await db.admin.query(
    `INSERT INTO artifacts (id, product_id, kind, version, status, content, content_hash, produced_by_task)
     VALUES ($1, $2, 'html', 1, 'published', '{"html":"<p>x</p>"}'::jsonb, 'h', $3)`,
    [artifactId, productId, task],
  );
  return { productId, artifactId };
}

describe('POST /api/feedback', () => {
  it('exige sessão', async () => {
    const res = await apiPost(t, '/api/feedback', {
      target: { kind: 'retention_draft', id: uuidv7() },
      text: 'Está errado.',
      channel: 'jarvis',
    });
    expect(res.statusCode).toBe(401);
  });

  it('valida o contrato: texto curto, alvo desconhecido e campo a mais são recusados', async () => {
    const id = uuidv7();
    for (const body of [
      { target: { kind: 'retention_draft', id }, text: 'x', channel: 'jarvis' },
      { target: { kind: 'policy', id }, text: 'Está errado.', channel: 'jarvis' },
      { target: { kind: 'retention_draft', id }, text: 'Está errado.', channel: 'email' },
      { target: { kind: 'retention_draft', id }, text: 'Está errado.', channel: 'jarvis', x: 1 },
    ]) {
      expect((await apiPost(t, '/api/feedback', body, { cookie })).statusCode).toBe(400);
    }
    const missing = await apiPost(
      t,
      '/api/feedback',
      { target: { kind: 'retention_draft', id }, text: 'Está errado.', channel: 'jarvis' },
      { cookie },
    );
    expect(missing.statusCode).toBe(404);
    expect(missing.json()).toMatchObject({ code: 'feedback.target_not_found' });
  });

  it('grava a queixa e o evento do dono, e pede a versão seguinte do rascunho ao A9', async () => {
    const draftId = await seedDraft();
    const text = 'O assunto "Last chance" grita. Escreva calmo.';
    const res = await apiPost(
      t,
      '/api/feedback',
      { target: { kind: 'retention_draft', id: draftId }, text, channel: 'voice' },
      { cookie },
    );
    expect(res.statusCode, res.body).toBe(201);
    const accepted = FeedbackAccepted.parse(res.json());
    expect(accepted).toMatchObject({ agent: 'A9', redo: { status: 'queued' } });

    const { rows } = await db.admin.query(
      'SELECT target_kind, target_id, agent, product_id, text, channel FROM owner_feedback WHERE id = $1',
      [accepted.feedbackId],
    );
    expect(rows[0]).toEqual({
      target_kind: 'retention_draft',
      target_id: draftId,
      agent: 'A9',
      product_id: null,
      text,
      channel: 'voice',
    });
    const { rows: events } = await db.admin.query<{ actor: string; payload: unknown }>(
      `SELECT actor, payload FROM events WHERE type = 'feedback.reported' AND subject_id = $1`,
      [accepted.feedbackId],
    );
    expect(events).toEqual([
      {
        actor: 'operator',
        payload: {
          feedbackId: accepted.feedbackId,
          targetKind: 'retention_draft',
          targetId: draftId,
          agent: 'A9',
          channel: 'voice',
        },
      },
    ]);
    const [job] = await jobs();
    expect(RetentionDraftJob.parse(job?.data).flow).toBe('winback');
  });

  it('quando refazer agora não cabe (página já no ar), a queixa fica e a resposta diz por quê', async () => {
    const { productId, artifactId } = await seedPublishedPage();
    const res = await apiPost(
      t,
      '/api/feedback',
      {
        target: { kind: 'artifact', id: artifactId },
        text: 'A medida está errada.',
        channel: 'jarvis',
      },
      { cookie },
    );
    expect(res.statusCode, res.body).toBe(201);
    const accepted = FeedbackAccepted.parse(res.json());
    expect(accepted.agent).toBe('A4');
    expect(accepted.redo.status).toBe('not_available');
    expect(accepted.redo.detail).toMatch(/PUBLISHED/);
    expect(accepted.redo.detail).toMatch(/próxima versão já leva a sua queixa/);
    const { rows } = await db.admin.query('SELECT product_id FROM owner_feedback WHERE id = $1', [
      accepted.feedbackId,
    ]);
    expect(rows[0]).toEqual({ product_id: productId });
    // Nenhum reenvio do produto aconteceu.
    const { rows: submitted } = await db.admin.query(
      `SELECT 1 FROM events WHERE type = 'product.submitted' AND subject_id = $1`,
      [productId],
    );
    expect(submitted).toHaveLength(0);
  });
});
