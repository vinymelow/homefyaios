/**
 * O cartão "Aprender isto?" e a regressão (M11; ADR-049 §3, §4 e §5; ROADMAP T-1106 e T-1107), de ponta a ponta no banco real:
 *   - a lição do Instrutor nasce como proposta `agent.apply_revision` e a política abre o cartão (nunca libera sozinha; vai ao WhatsApp);
 *   - aplicar exige a passkey no Jarvis (o WhatsApp vale sem ela); aplicada, grava a decisão, o caso de teste e o `agent.revision.applied`, e a
 *     próxima tarefa do agente roda com a camada (o `prompt_version` muda);
 *   - "Não" rejeita pelo dono; "Ajustar" rejeita e chama o Instrutor de novo com o ajuste;
 *   - uma revisão que apagaria a regra de uma lição aplicada é segurada pela regressão (motivo `regression`, ator `system`) e o cartão diz o caso;
 *   - desfazer grava e aplica a inversa (nada se apaga), e o caso da lição desfeita deixa de valer.
 */
import { AgentRevision } from '@homefy/contracts/agents';
import { ForbiddenError, uuidv7 } from '@homefy/core';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { baseOnly, PromptOverlay } from '../../src/agents/overlay';
import { assembleAll } from '../../src/agents/prompts';
import { contentHashOf } from '../../src/lib/canonical';
import { adjustRevision } from '../../src/learning/adjust';
import { inverseChanges, RevisionApplier, REGRESSION_RULE } from '../../src/learning/apply';
import { LEARNING_QUEUES } from '../../src/learning/queues';
import { handleLearningEvent } from '../../src/learning/watcher';
import { emit } from '../../src/ledger/emit';
import { loadEvent } from '../../src/ledger/event-job';
import { getApprovalCard } from '../../src/policy/cards';
import { PolicyEngine } from '../../src/policy/engine';
import { loadPolicyConfig } from '../../src/policy/loader';
import { pipelineFor } from '../agents/support';
import { createRig, type Rig } from '../orchestrator/rig';

let rig: Rig;
let p: ReturnType<typeof pipelineFor>;
let engine: PolicyEngine;
let applier: RevisionApplier;
const prompts = assembleAll();

beforeAll(async () => {
  rig = await createRig();
  p = pipelineFor(rig);
  applier = new RevisionApplier({ prompts });
  engine = new PolicyEngine({
    pool: rig.api,
    config: loadPolicyConfig(),
    effects: { 'agent.apply_revision': applier },
  });
});
afterAll(async () => {
  await rig.close();
});

const one = async <T extends object>(sql: string, params: unknown[] = []): Promise<T> =>
  (await rig.admin.query<T>(sql, params)).rows[0] as T;

/** Um rascunho do fluxo; devolve o id e a versão do prompt da tarefa que o escreveu. */
async function draft(flow: 'winback' | 'abandoned_checkout' = 'winback') {
  const requestId = uuidv7();
  const runtime = p.makeRuntime();
  await runtime.runRetentionDraft({ flow, requestId });
  return one<{ id: string; prompt_version: string }>(
    `SELECT d.id, t.prompt_version FROM retention_drafts d JOIN agent_tasks t ON t.id = d.produced_by_task WHERE d.request_id = $1`,
    [requestId],
  );
}

/** Uma queixa sobre um rascunho (o que a API grava no T-1105). */
async function complain(draftId: string, text: string): Promise<string> {
  const id = uuidv7();
  await rig.api.query(
    `INSERT INTO owner_feedback (id, target_kind, target_id, agent, text, channel) VALUES ($1, 'retention_draft', $2, 'A9', $3, 'jarvis')`,
    [id, draftId, text],
  );
  return id;
}

/** Queixa, versão nova aprovada (colada), o vigia pede a lição, o Instrutor a propõe e a política abre o cartão. */
async function lessonCard(text: string) {
  const v1 = await draft();
  const feedbackId = await complain(v1.id, text);
  const v2 = await draft();
  const pasted = await emit(rig.api, {
    type: 'retention.draft.pasted',
    subject: { type: 'retention_draft', id: v2.id },
    actor: 'operator',
    payload: { draftId: v2.id, flow: 'winback', version: 2 },
  });
  expect(
    await handleLearningEvent(
      { pool: rig.pool, jobs: rig.queue },
      await loadEvent(rig.pool, pasted.id),
    ),
  ).toBe(1);
  const queued = await one<{ data: unknown }>(
    `SELECT data FROM pgboss.job WHERE name = $1 AND data ->> 'feedbackId' = $2`,
    [LEARNING_QUEUES.instruct, feedbackId],
  );
  const result = await p.makeRuntime().runInstructor(queued.data as never);
  expect(result).toMatchObject({ kind: 'finished', status: 'succeeded' });
  const revision = await one<{ id: string }>(
    'SELECT id FROM agent_revisions WHERE feedback_id = $1',
    [feedbackId],
  );
  const proposal = await one<{ id: string; proposed_by: string; status: string }>(
    `SELECT id, proposed_by, status FROM proposals WHERE payload ->> 'revisionId' = $1`,
    [revision.id],
  );
  expect(proposal).toMatchObject({ proposed_by: 'agent:A10', status: 'pending_policy' });
  const evaluated = await engine.evaluateProposal(proposal.id);
  expect(evaluated).toMatchObject({ evaluated: true, decision: 'REQUIRE_APPROVAL' });
  if (!evaluated.evaluated || evaluated.shortCode === null) throw new Error('sem cartão');
  return {
    feedbackId,
    revisionId: revision.id,
    proposalId: proposal.id,
    code: evaluated.shortCode,
  };
}

const decisionOf = async (
  revisionId: string,
): Promise<{ decision: string; reason: string; channel: string } | undefined> =>
  (
    await rig.admin.query<{ decision: string; reason: string; channel: string }>(
      'SELECT decision, reason, channel FROM agent_revision_decisions WHERE revision_id = $1',
      [revisionId],
    )
  ).rows[0];

describe('o cartão "Aprender isto?"', () => {
  it('nasce do Instrutor, vai ao WhatsApp e mostra a lição; aplicar no Jarvis exige a passkey', async () => {
    const card = await lessonCard('Escreva o assunto sem pontos de exclamação.');
    const requested = await one<{ payload: { channels: string[] } }>(
      `SELECT payload FROM events WHERE type = 'approval.requested' AND payload ->> 'proposalId' = $1`,
      [card.proposalId],
    );
    expect(requested.payload.channels).toEqual(['whatsapp', 'jarvis']);
    const view = await getApprovalCard(rig.api, card.code, engine);
    expect(view?.strongRequired).toBe(true);
    expect(view?.summary).toMatchObject({
      kind: 'agent_revision',
      revisionId: card.revisionId,
      agent: 'A9',
      revisionKind: 'lesson',
      decision: null,
      regression: null,
    });

    await expect(
      engine.decide({
        shortCode: card.code,
        decision: 'approve',
        note: '',
        via: 'jarvis',
        strong: false,
      }),
    ).rejects.toBeInstanceOf(ForbiddenError);
    expect(await decisionOf(card.revisionId)).toBeUndefined();
  });

  it('Sim: aplica, grava o caso de teste e o evento; a próxima tarefa do A9 roda com a camada', async () => {
    const before = await draft();
    expect(before.prompt_version).toBe(prompts.get('A9')?.hash);
    const card = await lessonCard('Não use a palavra "hurry" no texto.');
    const decided = await engine.decide({
      shortCode: card.code,
      decision: 'approve',
      note: '',
      via: 'jarvis',
      strong: true,
    });
    expect(decided.outcome).toBe('approved');
    expect(await decisionOf(card.revisionId)).toEqual({
      decision: 'applied',
      reason: 'owner',
      channel: 'jarvis',
    });
    const evalCase = await one<{ agent: string; must_not: string }>(
      'SELECT agent, must_not FROM agent_eval_cases WHERE revision_id = $1',
      [card.revisionId],
    );
    expect(evalCase.agent).toBe('A9');
    const applied = await one<{ actor: string; payload: unknown }>(
      `SELECT actor, payload FROM events WHERE type = 'agent.revision.applied' AND subject_id = $1`,
      [card.revisionId],
    );
    expect(applied).toEqual({
      actor: 'operator',
      payload: {
        revisionId: card.revisionId,
        agent: 'A9',
        kind: 'lesson',
        revertsRevisionId: null,
      },
    });

    // A próxima tarefa do A9 roda com a camada: a versão do prompt é a composta (base + camada), e a lição está no texto.
    const overlay = new PromptOverlay({ mode: 'on' });
    const runtime = new (await import('../../src/agents/runtime')).AgentRuntime({
      pool: rig.agents,
      runner: new (await import('../../src/agents/runner.fake')).FakeAgentRunner(),
      fetcher: new (await import('../../src/agents/web/fixture-fetcher')).FixturePageFetcher(),
      prompts,
      overlay,
      settings: (await import('../../src/agents/settings')).DEFAULT_AGENT_SETTINGS,
    });
    const requestId = uuidv7();
    await runtime.runRetentionDraft({ flow: 'winback', requestId });
    const after = await one<{
      prompt_version: string;
      input: { prompt?: { revisions: string[] } };
    }>(
      `SELECT t.prompt_version, t.input FROM retention_drafts d JOIN agent_tasks t ON t.id = d.produced_by_task WHERE d.request_id = $1`,
      [requestId],
    );
    expect(after.prompt_version).not.toBe(before.prompt_version);
    expect(after.input.prompt?.revisions).toContain(card.revisionId);
    const composed = await overlay.compose(rig.agents, prompts.get('A9') as never, {
      productId: null,
    });
    expect(composed.text).toContain('Owner lesson: Não use a palavra [citação 1] no texto.');
    expect(composed.hash).not.toBe(baseOnly(prompts.get('A9') as never).hash);
  });

  it('Não: rejeita pelo dono; Ajustar: rejeita e chama o Instrutor de novo com o ajuste', async () => {
    const no = await lessonCard('O e-mail está longo demais.');
    expect(
      (
        await engine.decide({
          shortCode: no.code,
          decision: 'reject',
          note: '',
          via: 'whatsapp',
          strong: false,
        })
      ).outcome,
    ).toBe('rejected');
    expect(await decisionOf(no.revisionId)).toEqual({
      decision: 'rejected',
      reason: 'owner',
      channel: 'whatsapp',
    });

    const adjust = await lessonCard('O tom está frio.');
    const client = await rig.api.connect();
    try {
      await client.query('BEGIN');
      await adjustRevision(
        client,
        { engine, jobs: rig.queue },
        {
          shortCode: adjust.code,
          revisionId: adjust.revisionId,
          text: 'Vale só para reconquista.',
          via: 'jarvis',
        },
      );
      await client.query('COMMIT');
    } finally {
      client.release();
    }
    expect((await decisionOf(adjust.revisionId))?.decision).toBe('rejected');
    const job = await one<{ data: { adjust: { revisionId: string; text: string } } }>(
      `SELECT data FROM pgboss.job WHERE name = $1 AND data -> 'adjust' ->> 'revisionId' = $2`,
      [LEARNING_QUEUES.instruct, adjust.revisionId],
    );
    expect(job.data.adjust.text).toBe('Vale só para reconquista.');
    const rerun = await p.makeRuntime().runInstructor(job.data as never);
    expect(rerun).toMatchObject({ kind: 'finished', status: 'succeeded' });
    const second = await one<{ content: AgentRevision }>(
      'SELECT content FROM agent_revisions WHERE feedback_id = $1 AND id <> $2',
      [adjust.feedbackId, adjust.revisionId],
    );
    expect(second.content.rule).toContain('Vale só para reconquista.');
  });
});

describe('regressão (T-1107)', () => {
  it('uma edição que apagaria a regra de uma lição aplicada é segurada, com o caso no cartão', async () => {
    const lesson = await lessonCard('Nunca prometa entrega em 2 dias.');
    await engine.decide({
      shortCode: lesson.code,
      decision: 'approve',
      note: '',
      via: 'whatsapp',
      strong: false,
    });
    expect((await decisionOf(lesson.revisionId))?.decision).toBe('applied');
    const learned = AgentRevision.parse(
      (
        await one<{ content: unknown }>('SELECT content FROM agent_revisions WHERE id = $1', [
          lesson.revisionId,
        ])
      ).content,
    );

    // Uma edição (como o Instrutor a proporia num pedido de mudança) que tira o texto que a lição pôs no arquivo do A9.
    const edit = AgentRevision.parse({
      agent: 'A9',
      kind: 'edit',
      scope: 'agent',
      scope_ref: null,
      rule: null,
      changes: inverseChanges(learned.changes),
      test_case: null,
      new_agent: null,
      feedback_id: null,
      owner_summary: 'Encurtar a ficha do A9.',
    });
    const task = uuidv7();
    await rig.agents.query(
      `INSERT INTO agent_tasks (id, agent, model, prompt_version, input, status, finished_at) VALUES ($1, 'A10', 'sonnet', 'h', '{}'::jsonb, 'succeeded', now())`,
      [task],
    );
    const editId = uuidv7();
    await rig.agents.query(
      `INSERT INTO agent_revisions (id, agent, kind, scope, scope_ref, paths, content, content_hash, produced_by_task)
       VALUES ($1, 'A9', 'edit', 'agent', NULL, $2, $3::jsonb, $4, $5)`,
      [editId, edit.changes.map((c) => c.path), JSON.stringify(edit), contentHashOf(edit), task],
    );
    const proposalId = uuidv7();
    await rig.agents.query(
      `INSERT INTO proposals (id, agent_task_id, proposed_by, action_type, target, payload, rationale, risk, expires_at)
       VALUES ($1, $2, 'agent:A10', 'agent.apply_revision', $3::jsonb, $4::jsonb, 'Encurtar a ficha do A9.', 'low', now() + interval '1 hour')`,
      [
        proposalId,
        task,
        JSON.stringify({ type: 'agent_revision', revisionId: editId, agent: 'A9' }),
        JSON.stringify({
          revisionId: editId,
          agent: 'A9',
          kind: 'edit',
          scope: 'agent',
          scopeRef: null,
        }),
      ],
    );
    const evaluated = await engine.evaluateProposal(proposalId);
    if (!evaluated.evaluated || evaluated.shortCode === null) throw new Error('sem cartão');

    const decided = await engine.decide({
      shortCode: evaluated.shortCode,
      decision: 'approve',
      note: '',
      via: 'whatsapp',
      strong: false,
    });
    expect(decided.outcome).toBe('voided');
    expect(decided.ruleIds).toEqual([REGRESSION_RULE]);
    expect(decided.reason).toContain('Nunca prometa entrega em 2 dias');
    expect(await decisionOf(editId)).toEqual({
      decision: 'rejected',
      reason: 'regression',
      channel: 'whatsapp',
    });
    const rejected = await one<{ actor: string; payload: { reason: string } }>(
      `SELECT actor, payload FROM events WHERE type = 'agent.revision.rejected' AND subject_id = $1`,
      [editId],
    );
    expect(rejected).toMatchObject({ actor: 'system', payload: { reason: 'regression' } });
    const view = await getApprovalCard(rig.api, evaluated.shortCode, engine);
    expect(view?.summary).toMatchObject({
      kind: 'agent_revision',
      decision: { decision: 'rejected', reason: 'regression' },
      regression: { input: learned.test_case?.input },
    });
  });

  it('desfazer grava e aplica a inversa; o caso da lição desfeita deixa de valer', async () => {
    const lesson = await lessonCard('Assine como Homefy, não como equipe.');
    await engine.decide({
      shortCode: lesson.code,
      decision: 'approve',
      note: '',
      via: 'whatsapp',
      strong: false,
    });
    const client = await rig.api.connect();
    let undo: Awaited<ReturnType<RevisionApplier['undo']>>;
    try {
      await client.query('BEGIN');
      undo = await applier.undo(client, lesson.revisionId, 'jarvis');
      await client.query('COMMIT');
    } finally {
      client.release();
    }
    expect(undo.result.applied).toBe(true);
    const inverse = await one<{ reverts_revision_id: string; kind: string }>(
      'SELECT reverts_revision_id, kind FROM agent_revisions WHERE id = $1',
      [undo.undoRevisionId],
    );
    expect(inverse).toEqual({ reverts_revision_id: lesson.revisionId, kind: 'edit' });
    const composed = await new PromptOverlay({ mode: 'on' }).compose(
      rig.agents,
      prompts.get('A9') as never,
      { productId: null },
    );
    expect(composed.text).not.toContain('Assine como Homefy, não como equipe.');
    // A lição desfeita continua no banco (INV-009), mas o caso dela não roda mais.
    expect(await decisionOf(lesson.revisionId)).toMatchObject({ decision: 'applied' });
  });
});
