/**
 * O estúdio de agentes no processo dos agentes (M11; ADR-049 §7; ROADMAP T-1109). Postgres real; o modelo é o roteiro do modo falso.
 *   - "Criar agente": o Instrutor escreve UMA revisão `create` (o código escolhe `U01`, `U02`…; nome de arquivo livre), com o cartão; o que o agente
 *     novo não faria com as ferramentas de leitura (escrever, rodar sozinho) vira pedido de construção.
 *   - "Desativar" pedido em texto: um agente de que um playbook depende não sai (pedido de construção dizendo qual).
 *   - "Rodar" um agente criado: só as ferramentas de leitura do catálogo, o contrato genérico; a proposta vira o cartão da decisão do dono; um
 *     agente desativado não roda.
 *   INV-001  o agente da tela só lê e só pede decisão;  INV-005  saída validada;  INV-009  tudo no Ledger;  INV-011  desativado não roda.
 */
import { AgentRevision, BuildRequest } from '@homefy/contracts/agents';
import { uuidv7 } from '@homefy/core';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { readCustomAgent } from '../../src/agents/custom';
import { FakeAgentRunner } from '../../src/agents/runner.fake';
import { AgentRuntime } from '../../src/agents/runtime';
import { assembleAll } from '../../src/agents/prompts';
import { DEFAULT_AGENT_SETTINGS } from '../../src/agents/settings';
import { FixturePageFetcher } from '../../src/agents/web/fixture-fetcher';
import { CUSTOM_AGENT_TOOLS } from '../../src/agents/tools/catalog';
import { RevisionApplier } from '../../src/learning/apply';
import { captureLogger } from '../helpers';
import { createRig, type Rig } from '../orchestrator/rig';
import { withTransaction } from '@homefy/db';

let rig: Rig;
let runtime: AgentRuntime;
const NOW = new Date('2026-10-29T12:00:00Z');
const prompts = assembleAll();
const dependents = new Map([['A1', ['PLB-SALES-001']]]);

beforeAll(async () => {
  rig = await createRig();
  runtime = new AgentRuntime({
    pool: rig.agents,
    runner: new FakeAgentRunner({ clock: () => NOW }),
    fetcher: new FixturePageFetcher(undefined, () => NOW),
    prompts,
    settings: DEFAULT_AGENT_SETTINGS,
    dependents,
    clock: () => NOW,
    logger: captureLogger(),
  });
});
afterAll(async () => {
  await rig.close();
});

const createJob = (text: string) => ({
  kind: 'create_request' as const,
  requestId: uuidv7(),
  text,
  channel: 'jarvis' as const,
  correlationId: uuidv7(),
});

async function revisionOf(taskId: string) {
  const { rows } = await rig.admin.query<{
    id: string;
    agent: string;
    kind: string;
    content: unknown;
  }>('SELECT id, agent, kind, content FROM agent_revisions WHERE produced_by_task = $1', [taskId]);
  return rows;
}

/** Aplica a revisão como o dono no cartão (a API grava a decisão). */
async function applyAsOwner(revisionId: string): Promise<void> {
  const applier = new RevisionApplier({ prompts, dependents });
  await withTransaction(rig.api, (tx) => applier.apply(tx, revisionId, 'jarvis'));
}

describe('"Criar agente": o Instrutor escreve o agente; o dono aplica', () => {
  let first: string;

  it('grava UM create com o número escolhido pelo código, o cartão e o evento do Instrutor', async () => {
    const result = await runtime.runInstructor(
      createJob('Um agente que resume as ofertas ativas e a fase do calendário'),
    );
    expect(result).toMatchObject({ kind: 'finished', status: 'succeeded' });
    if (result.kind !== 'finished') return;
    const [row] = await revisionOf(result.taskId);
    expect(row).toMatchObject({ agent: 'U01', kind: 'create' });
    const revision = AgentRevision.parse(row?.content);
    expect(revision.agent).toBeNull(); // o contrato: o número sai do código
    expect(revision.new_agent).toMatchObject({ output_contract: 'AgentNote' });
    const slug = revision.new_agent?.slug as string;
    expect(revision.changes.map((c) => c.path)).toEqual([`.claude/agents/${slug}.md`]);
    first = row?.id as string;

    const proposals = await rig.admin.query(
      `SELECT proposed_by, action_type, target FROM proposals WHERE agent_task_id = $1`,
      [result.taskId],
    );
    expect(proposals.rows).toEqual([
      {
        proposed_by: 'agent:A10',
        action_type: 'agent.apply_revision',
        target: { type: 'agent_revision', revisionId: first, agent: 'U01' },
      },
    ]);
    const events = await rig.admin.query(
      `SELECT actor, payload FROM events WHERE type = 'agent.revision.proposed' AND subject_id = $1`,
      [first],
    );
    expect(events.rows).toEqual([
      {
        actor: 'agent:A10',
        payload: { revisionId: first, agent: 'U01', kind: 'create', scope: 'agent', files: 1 },
      },
    ]);
  });

  it('o segundo pedido com o mesmo assunto ganha outro número e outro nome de arquivo', async () => {
    const result = await runtime.runInstructor(
      createJob('Um agente que resume as ofertas ativas e a fase do calendário'),
    );
    if (result.kind !== 'finished') throw new Error('não rodou');
    const [row] = await revisionOf(result.taskId);
    expect(row?.agent).toBe('U02');
    const a = AgentRevision.parse(
      (await rig.admin.query('SELECT content FROM agent_revisions WHERE id = $1', [first])).rows[0]
        ?.content,
    );
    const b = AgentRevision.parse(row?.content);
    expect(b.new_agent?.slug).not.toBe(a.new_agent?.slug);
  });

  it('aplicado, o agente existe: registro, eventos e a base do prompt vem da revisão', async () => {
    await applyAsOwner(first);
    const registry = await rig.admin.query(
      `SELECT agent, action, output_contract FROM agent_registry WHERE revision_id = $1`,
      [first],
    );
    expect(registry.rows).toEqual([
      { agent: 'U01', action: 'created', output_contract: 'AgentNote' },
    ]);
    const events = await rig.admin.query<{ type: string; actor: string }>(
      `SELECT type, actor FROM events WHERE subject_id IN ($1, 'U01') AND type IN ('agent.revision.applied', 'agent.created') ORDER BY seq`,
      [first],
    );
    expect(events.rows).toEqual([
      { type: 'agent.revision.applied', actor: 'operator' },
      { type: 'agent.created', actor: 'operator' },
    ]);
    const custom = await readCustomAgent(rig.agents, 'U01');
    expect(custom?.prompt.text).toContain('Owner request: Um agente que resume as ofertas');
    expect(custom?.prompt.text).toContain('You are running inside Alfred');
  });

  it('pedido que o agente só faria escrevendo ou rodando sozinho vira pedido de construção (sem agente)', async () => {
    const result = await runtime.runInstructor(
      createJob('Crie um agente que publique as ofertas no Instagram todo dia'),
    );
    if (result.kind !== 'finished') throw new Error('não rodou');
    expect(await revisionOf(result.taskId)).toEqual([]);
    const { rows } = await rig.admin.query<{ agent: string | null; content: unknown }>(
      'SELECT agent, content FROM build_requests WHERE produced_by_task = $1',
      [result.taskId],
    );
    expect(rows).toHaveLength(1);
    expect(rows[0]?.agent).toBeNull();
    const request = BuildRequest.parse(rows[0]?.content);
    expect(request.missing.map((m) => m.kind).sort()).toEqual(['integration', 'playbook_step']);
  });
});

describe('"Desativar" pedido em texto', () => {
  it('um agente de que um playbook depende não sai: vira pedido de construção dizendo qual', async () => {
    const result = await runtime.runInstructor({
      kind: 'change_request',
      requestId: uuidv7(),
      agent: 'A1',
      text: 'Desative o A1 por enquanto',
      channel: 'jarvis',
      correlationId: uuidv7(),
    });
    if (result.kind !== 'finished') throw new Error('não rodou');
    expect(await revisionOf(result.taskId)).toEqual([]);
    const { rows } = await rig.admin.query<{ content: unknown }>(
      'SELECT content FROM build_requests WHERE produced_by_task = $1',
      [result.taskId],
    );
    const request = BuildRequest.parse(rows[0]?.content);
    expect(request.missing).toEqual([
      expect.objectContaining({
        kind: 'playbook_step',
        description: expect.stringContaining('PLB-SALES-001'),
      }),
    ]);
  });

  it('um agente sem playbook: a revisão disable vai ao cartão', async () => {
    const result = await runtime.runInstructor({
      kind: 'change_request',
      requestId: uuidv7(),
      agent: 'A8',
      text: 'Desative o A8',
      channel: 'voice',
      correlationId: uuidv7(),
    });
    if (result.kind !== 'finished') throw new Error('não rodou');
    const [row] = await revisionOf(result.taskId);
    expect(row).toMatchObject({ agent: 'A8', kind: 'disable' });
  });
});

describe('"Rodar" um agente criado', () => {
  const runJob = (question: string) => ({
    kind: 'custom_run' as const,
    requestId: uuidv7(),
    agent: 'U01',
    question,
    correlationId: uuidv7(),
  });

  it('roda só com as ferramentas de leitura do catálogo e devolve a nota (AgentNote); a pergunta é do dono', async () => {
    const result = await runtime.runCustomAgent(runJob('O que está ativo hoje?'));
    expect(result).toMatchObject({ kind: 'finished', status: 'succeeded', artifactId: null });
    if (result.kind !== 'finished') return;
    const { rows } = await rig.admin.query<{
      agent: string;
      product_id: string | null;
      output: { title: string; owner_note: string[] };
      input: { taskInput: { custom: { ownerQuestion: string; contract: string } } };
    }>('SELECT agent, product_id, output, input FROM agent_tasks WHERE id = $1', [result.taskId]);
    expect(rows[0]).toMatchObject({ agent: 'U01', product_id: null });
    expect(rows[0]?.output.title).toContain('O que está ativo hoje?');
    expect(rows[0]?.input.taskInput.custom).toMatchObject({
      ownerQuestion: 'O que está ativo hoje?',
      contract: 'AgentNote',
    });
    const events = await rig.admin.query<{ actor: string }>(
      `SELECT actor FROM events WHERE type = 'agent.task.finished' AND subject_id = $1`,
      [result.taskId],
    );
    expect(events.rows).toEqual([{ actor: 'agent:U01' }]);
    // Nenhuma proposta nasce de uma nota.
    expect(
      (await rig.admin.query('SELECT 1 FROM proposals WHERE agent_task_id = $1', [result.taskId]))
        .rows,
    ).toEqual([]);
    expect(CUSTOM_AGENT_TOOLS).toEqual([
      'get_calendar',
      'get_active_offers',
      'get_returns_policy',
      'catalog_search',
    ]);
  });

  it('o mesmo pedido não roda duas vezes', async () => {
    const job = runJob('Quais ofertas?');
    await runtime.runCustomAgent(job);
    expect(await runtime.runCustomAgent(job)).toEqual({
      kind: 'skipped',
      reason: 'already_finished',
    });
  });

  it('um agente que propõe: a proposta vira agent.owner_decision assinada por ele, sem alvo de executor', async () => {
    const result = await runtime.runInstructor(
      createJob('Um agente que propõe a decisão de qual oferta destacar'),
    );
    if (result.kind !== 'finished') throw new Error('não rodou');
    const [row] = await revisionOf(result.taskId);
    expect(AgentRevision.parse(row?.content).new_agent?.output_contract).toBe('AgentProposal');
    await applyAsOwner(row?.id as string);

    const run = await runtime.runCustomAgent({
      ...runJob('Destacar qual oferta?'),
      agent: row?.agent as string,
    });
    if (run.kind !== 'finished') throw new Error('não rodou');
    const { rows } = await rig.admin.query(
      `SELECT proposed_by, action_type, target, payload ->> 'agent' AS agent FROM proposals WHERE agent_task_id = $1`,
      [run.taskId],
    );
    expect(rows).toEqual([
      {
        proposed_by: `agent:${row?.agent}`,
        action_type: 'agent.owner_decision',
        target: { type: 'agent', agent: row?.agent },
        agent: row?.agent,
      },
    ]);
  });

  it('desativado, não roda (nada gasta); reativado, volta', async () => {
    const applier = new RevisionApplier({ prompts, dependents });
    const off = uuidv7();
    const content = {
      agent: 'U01',
      kind: 'disable',
      scope: 'agent',
      scope_ref: null,
      rule: null,
      changes: [],
      test_case: null,
      new_agent: null,
      feedback_id: null,
      owner_summary: 'Desativar o U01.',
    };
    await rig.api.query(
      `INSERT INTO agent_revisions (id, agent, kind, scope, paths, content, content_hash) VALUES ($1, 'U01', 'disable', 'agent', '{}', $2::jsonb, $3)`,
      [off, JSON.stringify(content), 'a'.repeat(64)],
    );
    await withTransaction(rig.api, (tx) => applier.apply(tx, off, 'jarvis'));
    expect(await runtime.runCustomAgent(runJob('Ainda roda?'))).toEqual({
      kind: 'skipped',
      reason: 'disabled',
    });
    const { undoRevisionId } = await withTransaction(rig.api, (tx) =>
      applier.undo(tx, off, 'jarvis'),
    );
    const kinds = await rig.admin.query(
      `SELECT kind, reverts_revision_id FROM agent_revisions WHERE id = $1`,
      [undoRevisionId],
    );
    expect(kinds.rows).toEqual([{ kind: 'enable', reverts_revision_id: off }]);
    expect(await runtime.runCustomAgent(runJob('E agora?'))).toMatchObject({
      kind: 'finished',
      status: 'succeeded',
    });
  });
});
