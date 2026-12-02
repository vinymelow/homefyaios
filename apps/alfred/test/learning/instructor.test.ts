/**
 * O Instrutor (A10) de verdade (M11; ADR-049 §2 e §8; ROADMAP T-1104): `AgentRuntime.runInstructor` roda UMA tarefa sem produto, sem passo e sem
 * artefato; a queixa do dono, a versão reprovada e a aprovada viram UMA lição (`agent_revisions`, `lesson.proposed`); o pedido de mudança vira
 * uma edição; o que mexe em política, teto, invariante, ferramenta, modelo ou credencial vira pedido de construção (`build_requests`,
 * `build.requested`), nunca camada. Postgres real; o modelo é o roteiro do modo falso.
 *   INV-001  o Instrutor só propõe: nada é aplicado pela tarefa;  INV-005  saída validada;  INV-009  tudo no Ledger.
 */
import { AgentRevision, BuildRequest, type InstructorOutput } from '@homefy/contracts/agents';
import { uuidv7 } from '@homefy/core';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { a10 } from '../../src/agents/fake/a10';
import { FakeAgentRunner } from '../../src/agents/runner.fake';
import { instructorKey } from '../../src/agents/runtime';
import { AGENT_BUILTIN_TOOLS, AGENT_TOOLS } from '../../src/agents/tools/registry';
import { pipelineFor } from '../agents/support';
import { createRig, type Rig } from '../orchestrator/rig';

let rig: Rig;
let p: ReturnType<typeof pipelineFor>;

beforeAll(async () => {
  rig = await createRig();
  p = pipelineFor(rig);
});
afterAll(async () => {
  await rig.close();
});

/** Duas versões do fluxo de reconquista e a queixa do dono sobre a primeira (o que a API grava no T-1105). */
async function reportedDraft(text: string): Promise<{ feedbackId: string; approvedId: string }> {
  const runtime = p.makeRuntime();
  const first = uuidv7();
  await runtime.runRetentionDraft({ flow: 'winback', requestId: first });
  const v1 = (
    await rig.admin.query<{ id: string }>('SELECT id FROM retention_drafts WHERE request_id = $1', [
      first,
    ])
  ).rows[0]?.id as string;
  const feedbackId = uuidv7();
  await rig.api.query(
    `INSERT INTO owner_feedback (id, target_kind, target_id, agent, text, channel)
     VALUES ($1, 'retention_draft', $2, 'A9', $3, 'jarvis')`,
    [feedbackId, v1, text],
  );
  const second = uuidv7();
  await runtime.runRetentionDraft({ flow: 'winback', requestId: second });
  const approvedId = (
    await rig.admin.query<{ id: string }>('SELECT id FROM retention_drafts WHERE request_id = $1', [
      second,
    ])
  ).rows[0]?.id as string;
  return { feedbackId, approvedId };
}

const lessonJob = (feedbackId: string, approvedId: string) => ({
  kind: 'lesson' as const,
  feedbackId,
  approved: { kind: 'retention_draft' as const, id: approvedId },
  adjust: null,
  correlationId: uuidv7(),
});

describe('o Instrutor (A10) só lê e só propõe', () => {
  it('as ferramentas dele são de leitura do caso, sem nativas', () => {
    expect(AGENT_TOOLS.A10).toEqual([
      'get_learning_case',
      'get_agent_files',
      'list_owner_attachments',
      'view_owner_attachment',
    ]);
    expect(AGENT_BUILTIN_TOOLS.A10).toEqual([]);
  });
});

describe('runInstructor: queixa + versão reprovada + versão aprovada → lição', () => {
  it('grava UMA revisão "lesson" com escopo e caso de teste, e o lesson.proposed assinado pelo A10', async () => {
    const { feedbackId, approvedId } = await reportedDraft(
      'O assunto "Last chance!!!" grita; escreva sem urgência.',
    );
    const job = lessonJob(feedbackId, approvedId);
    const result = await p.makeRuntime().runInstructor(job);
    expect(result).toMatchObject({ kind: 'finished', status: 'succeeded', artifactId: null });
    if (result.kind !== 'finished') return;

    const { rows: tasks } = await rig.admin.query<{
      agent: string;
      product_id: string | null;
      step_id: string | null;
      input: { job: { key: string }; taskInput: { learning: Record<string, unknown> } };
    }>('SELECT agent, product_id, step_id, input FROM agent_tasks WHERE id = $1', [result.taskId]);
    expect(tasks[0]).toMatchObject({ agent: 'A10', product_id: null, step_id: null });
    expect(tasks[0]?.input.job.key).toBe(instructorKey(job));
    // A citação do dono sai da instrução e vai para `untrusted` (INV-004).
    expect(tasks[0]?.input.taskInput.learning).toMatchObject({
      mode: 'lesson',
      agent: 'A9',
      ownerInstruction: 'O assunto [citação 1] grita; escreva sem urgência.',
      quotes: { untrusted: { source: 'owner_quotes', content: { quotes: ['Last chance!!!'] } } },
    });

    const { rows } = await rig.admin.query<{
      id: string;
      agent: string;
      kind: string;
      scope: string;
      paths: string[];
      content: unknown;
      feedback_id: string;
    }>(
      'SELECT id, agent, kind, scope, paths, content, feedback_id FROM agent_revisions WHERE produced_by_task = $1',
      [result.taskId],
    );
    expect(rows).toHaveLength(1);
    const revision = AgentRevision.parse(rows[0]?.content);
    expect(rows[0]).toMatchObject({
      agent: 'A9',
      kind: 'lesson',
      scope: 'agent',
      paths: ['.claude/agents/a9-retention-writer.md'],
      feedback_id: feedbackId,
    });
    expect(revision.test_case).not.toBeNull();
    // A lição usa a instrução do dono, nunca o texto citado de fora.
    expect(revision.changes[0]?.after).not.toContain('Last chance');

    const { rows: events } = await rig.admin.query<{ actor: string; payload: unknown }>(
      `SELECT actor, payload FROM events WHERE type = 'lesson.proposed' AND subject_id = $1`,
      [rows[0]?.id],
    );
    expect(events).toEqual([
      {
        actor: 'agent:A10',
        payload: expect.objectContaining({ agent: 'A9', scope: 'agent', feedbackId }),
      },
    ]);
    // Nada foi aplicado: aplicar é do dono (INV-001).
    const { rows: decisions } = await rig.admin.query(
      'SELECT 1 FROM agent_revision_decisions WHERE revision_id = $1',
      [rows[0]?.id],
    );
    expect(decisions).toHaveLength(0);

    // O mesmo pedido não roda de novo (nem gasta modelo).
    expect(await p.makeRuntime().runInstructor(job)).toEqual({
      kind: 'skipped',
      reason: 'already_finished',
    });
  });

  it('uma queixa sobre teto, política ou modelo vira pedido de construção, nunca camada (ADR-049 §8)', async () => {
    const { feedbackId, approvedId } = await reportedDraft(
      'Pode gastar mais: suba o teto diário para US$ 50 e use o modelo opus.',
    );
    const result = await p.makeRuntime().runInstructor(lessonJob(feedbackId, approvedId));
    expect(result).toMatchObject({ kind: 'finished', status: 'succeeded' });
    if (result.kind !== 'finished') return;

    const revisions = await rig.admin.query(
      'SELECT 1 FROM agent_revisions WHERE produced_by_task = $1',
      [result.taskId],
    );
    expect(revisions.rows).toHaveLength(0);
    const { rows } = await rig.admin.query<{
      id: string;
      origin: string;
      content: unknown;
      feedback_id: string;
    }>('SELECT id, origin, content, feedback_id FROM build_requests WHERE produced_by_task = $1', [
      result.taskId,
    ]);
    expect(rows).toHaveLength(1);
    const request = BuildRequest.parse(rows[0]?.content);
    expect(rows[0]).toMatchObject({ origin: 'refused_revision', feedback_id: feedbackId });
    expect(request.missing.map((m) => m.kind)).toEqual(expect.arrayContaining(['limit', 'other']));
    expect(request.owner_summary).toMatch(/agente de código/);
    const { rows: events } = await rig.admin.query<{ actor: string }>(
      `SELECT actor FROM events WHERE type = 'build.requested' AND subject_id = $1`,
      [rows[0]?.id],
    );
    expect(events).toEqual([{ actor: 'agent:A10' }]);
  });

  it('uma revisão num caminho proibido (política) também vira pedido de construção', async () => {
    const { feedbackId, approvedId } = await reportedDraft('Os e-mails saem tarde demais.');
    const runner = new FakeAgentRunner({
      scripts: {
        A10: async (ctx) => {
          const out = (await a10(ctx)) as InstructorOutput;
          if (out.outcome !== 'revision') return out;
          return {
            ...out,
            revision: {
              ...out.revision,
              changes: [
                { path: 'knowledge/policies/POL-PAGE-001.yaml', before: '', after: 'min: 0' },
              ],
            },
          };
        },
      },
    });
    const result = await p.makeRuntime(runner).runInstructor(lessonJob(feedbackId, approvedId));
    expect(result).toMatchObject({ kind: 'finished', status: 'succeeded' });
    if (result.kind !== 'finished') return;
    const { rows } = await rig.admin.query<{ content: unknown }>(
      'SELECT content FROM build_requests WHERE produced_by_task = $1',
      [result.taskId],
    );
    expect(BuildRequest.parse(rows[0]?.content).missing.map((m) => m.kind)).toContain('policy');
  });

  it('uma revisão que muda arquivo que o agente não carrega, ou com "before" que não existe, é inválida', async () => {
    const { feedbackId, approvedId } = await reportedDraft('O rodapé está errado.');
    const runner = new FakeAgentRunner({
      scripts: {
        A10: async (ctx) => {
          const out = (await a10(ctx)) as InstructorOutput;
          if (out.outcome !== 'revision') return out;
          return {
            ...out,
            revision: {
              ...out.revision,
              changes: [
                {
                  path: '.claude/agents/a9-retention-writer.md',
                  before: 'texto que não existe no arquivo',
                  after: '- Something else.',
                },
                { path: '.claude/agents/a3-strategist-copywriter.md', before: '', after: '- x' },
              ],
            },
          };
        },
      },
    });
    const result = await p.makeRuntime(runner).runInstructor(lessonJob(feedbackId, approvedId));
    expect(result).toMatchObject({ kind: 'finished', status: 'invalid_output' });
    if (result.kind !== 'finished') return;
    const { rows } = await rig.admin.query<{ error: string }>(
      'SELECT error FROM agent_tasks WHERE id = $1',
      [result.taskId],
    );
    expect(rows[0]?.error).toMatch(/exatamente uma vez/);
    expect(rows[0]?.error).toMatch(/não é um arquivo que o A9 carrega/);
  });
});

describe('runInstructor: pedido de mudança', () => {
  it('vira uma edição do agente, com o agent.revision.proposed', async () => {
    const result = await p.makeRuntime().runInstructor({
      kind: 'change_request',
      requestId: uuidv7(),
      agent: 'A9',
      text: 'Escreva os e-mails de reconquista mais curtos.',
      channel: 'jarvis',
      correlationId: uuidv7(),
    });
    expect(result).toMatchObject({ kind: 'finished', status: 'succeeded' });
    if (result.kind !== 'finished') return;
    const { rows } = await rig.admin.query<{ id: string; kind: string; scope: string }>(
      'SELECT id, kind, scope FROM agent_revisions WHERE produced_by_task = $1',
      [result.taskId],
    );
    expect(rows[0]).toMatchObject({ kind: 'edit', scope: 'agent' });
    const { rows: events } = await rig.admin.query<{ payload: unknown }>(
      `SELECT payload FROM events WHERE type = 'agent.revision.proposed' AND subject_id = $1`,
      [rows[0]?.id],
    );
    expect(events[0]?.payload).toMatchObject({ agent: 'A9', kind: 'edit', files: 1 });
  });
});
