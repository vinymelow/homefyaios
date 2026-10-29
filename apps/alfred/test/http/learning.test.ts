/**
 * `POST /api/feedback` (M11; ADR-049 §1; T-1105): "Reportar falha". Exige sessão e `Idempotency-Key`; valida `OwnerFeedback`; grava a queixa
 * (só-acréscimo), o `feedback.reported` do dono no Ledger (INV-009) e pede a versão seguinte ao agente dono, pelo mesmo caminho do pedido
 * daquela entrega (o rascunho de e-mail vai à fila do A9). Quando refazer agora não cabe, a queixa fica e a resposta diz por quê.
 */
import { FeedbackAccepted, RevisionDecisionResponse } from '@homefy/contracts/learning';
import { uuidv7 } from '@homefy/core';
import { installQueueSchema } from '@homefy/db';
import { createTestDatabase, type TestDatabase } from '@homefy/db/testing';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { LEARNING_QUEUES } from '../../src/learning/queues';
import { PgBossQueue } from '../../src/lib/queue';
import { PolicyEngine } from '../../src/policy/engine';
import { loadPolicyConfig } from '../../src/policy/loader';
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

describe('/api/agents/revisions/:id/* (o cartão "Aprender isto?", T-1106)', () => {
  /** Uma lição do Instrutor para o A9 e o cartão aberto pela política (o que o runtime e o E3 fazem). */
  async function lessonCard(text: string): Promise<{ revisionId: string; code: number }> {
    const revision = {
      agent: 'A9',
      kind: 'lesson',
      scope: 'agent',
      scope_ref: null,
      rule: text,
      changes: [
        {
          path: '.claude/agents/a9-retention-writer.md',
          before: '',
          after: `- Owner lesson: ${text}`,
        },
      ],
      test_case: { input: 'Winback email', must_not: text, expected: 'Follows the lesson' },
      new_agent: null,
      feedback_id: null,
      owner_summary: `Aprender: ${text}`,
    };
    const revisionId = uuidv7();
    const agents = db.pool('agents_rw');
    await agents.query(
      `INSERT INTO agent_revisions (id, agent, kind, scope, paths, content, content_hash)
       VALUES ($1, 'A9', 'lesson', 'agent', $2, $3::jsonb, $4)`,
      [
        revisionId,
        ['.claude/agents/a9-retention-writer.md'],
        JSON.stringify(revision),
        'a'.repeat(64),
      ],
    );
    const proposalId = uuidv7();
    await agents.query(
      `INSERT INTO proposals (id, proposed_by, action_type, target, payload, rationale, risk, expires_at)
       VALUES ($1, 'agent:A10', 'agent.apply_revision', $2::jsonb, $3::jsonb, $4, 'low', now() + interval '1 hour')`,
      [
        proposalId,
        JSON.stringify({ type: 'agent_revision', revisionId, agent: 'A9' }),
        JSON.stringify({ revisionId, agent: 'A9', kind: 'lesson', scope: 'agent', scopeRef: null }),
        `Aprender: ${text}`,
      ],
    );
    const evaluator = new PolicyEngine({ pool: db.pool('api_rw'), config: loadPolicyConfig() });
    const evaluated = await evaluator.evaluateProposal(proposalId);
    if (!evaluated.evaluated || evaluated.shortCode === null) throw new Error('sem cartão');
    return { revisionId, code: evaluated.shortCode };
  }

  const decisionOf = async (revisionId: string) =>
    (
      await db.admin.query(
        'SELECT decision, reason, channel FROM agent_revision_decisions WHERE revision_id = $1',
        [revisionId],
      )
    ).rows[0];

  it('aprovar exige a passkey recente (antes de olhar o pedido) e aplica', async () => {
    const { revisionId } = await lessonCard('Nada de urgência.');
    await db.admin.query(`UPDATE sessions SET last_strong_at = now() - interval '6 minutes'`);
    const weak = await apiPost(t, `/api/agents/revisions/${revisionId}/approve`, {}, { cookie });
    expect(weak.statusCode).toBe(403);
    expect(weak.json()).toMatchObject({ code: 'auth.recent_passkey_required' });
    expect(await decisionOf(revisionId)).toBeUndefined();

    await db.admin.query(`UPDATE sessions SET last_strong_at = now()`);
    const res = await apiPost(t, `/api/agents/revisions/${revisionId}/approve`, {}, { cookie });
    expect(res.statusCode, res.body).toBe(200);
    expect(RevisionDecisionResponse.parse(res.json())).toEqual({
      revisionId,
      outcome: 'applied',
      reason: null,
      failedCase: null,
      undoRevisionId: null,
    });
    expect(await decisionOf(revisionId)).toEqual({
      decision: 'applied',
      reason: 'owner',
      channel: 'jarvis',
    });

    // Desfazer: passkey recente; grava e aplica a inversa.
    const undo = await apiPost(t, `/api/agents/revisions/${revisionId}/undo`, {}, { cookie });
    expect(undo.statusCode, undo.body).toBe(200);
    const undone = RevisionDecisionResponse.parse(undo.json());
    expect(undone.outcome).toBe('applied');
    const { rows } = await db.admin.query(
      'SELECT reverts_revision_id FROM agent_revisions WHERE id = $1',
      [undone.undoRevisionId],
    );
    expect(rows[0]).toEqual({ reverts_revision_id: revisionId });
    const again = await apiPost(t, `/api/agents/revisions/${revisionId}/undo`, {}, { cookie });
    expect(again.statusCode).toBe(409);
    expect(again.json()).toMatchObject({ code: 'revision.already_undone' });
  });

  it('não e ajustar dispensam a passkey; ajustar chama o Instrutor de novo', async () => {
    await db.admin.query(`UPDATE sessions SET last_strong_at = now() - interval '6 minutes'`);
    const no = await lessonCard('Assunto curto.');
    const rejected = await apiPost(
      t,
      `/api/agents/revisions/${no.revisionId}/reject`,
      {},
      { cookie },
    );
    expect(rejected.statusCode, rejected.body).toBe(200);
    expect(RevisionDecisionResponse.parse(rejected.json()).outcome).toBe('rejected');
    expect(await decisionOf(no.revisionId)).toMatchObject({
      decision: 'rejected',
      reason: 'owner',
    });

    await installQueueSchema(db.admin, { queues: [{ name: LEARNING_QUEUES.instruct }] });
    const adjust = await lessonCard('Tom frio.');
    const res = await apiPost(
      t,
      `/api/agents/revisions/${adjust.revisionId}/reject`,
      { adjust: 'Só no fluxo de reconquista.' },
      { cookie },
    );
    expect(res.statusCode, res.body).toBe(200);
    expect(RevisionDecisionResponse.parse(res.json()).outcome).toBe('adjusting');
    const { rows } = await db.admin.query<{ data: { kind: string; text: string } }>(
      `SELECT data FROM pgboss.job WHERE name = $1`,
      [LEARNING_QUEUES.instruct],
    );
    // Sem queixa (a revisão foi gravada direto), o ajuste vira um pedido de mudança ao Instrutor.
    expect(rows.map((r) => r.data)).toEqual([
      expect.objectContaining({ kind: 'change_request', text: 'Só no fluxo de reconquista.' }),
    ]);
  });

  it('revisão desconhecida: 404', async () => {
    const res = await apiPost(t, `/api/agents/revisions/${uuidv7()}/reject`, {}, { cookie });
    expect(res.statusCode).toBe(404);
    expect(res.json()).toMatchObject({ code: 'revision.not_found' });
  });
});
