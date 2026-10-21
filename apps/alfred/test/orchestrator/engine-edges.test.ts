/**
 * Os cantos do orquestrador: o que só acontece quando algo deu errado fora dele (um estado corrompido, uma tarefa sem texto de
 * erro, uma proposta que sumiu) e os formatos de playbook que o do repositório não usa (terminal que não bloqueia, volta ao
 * mesmo passo, fim logo depois de um agente). Em todos, o padrão seguro é parar com o motivo dito, nunca andar às cegas.
 */
import { InvariantError, uuidv7 } from '@homefy/core';
import { afterEach, describe, expect, it } from 'vitest';
import { emit } from '../../src/ledger/emit';
import { loadEvent } from '../../src/ledger/event-job';
import { PlaybookRegistry, compilePlaybook } from '../../src/orchestrator/playbook-loader';
import type { LoadedPlaybook } from '../../src/orchestrator/playbook-loader';
import {
  PLAYBOOK_TEXT,
  agentJobs,
  createRig,
  eventsOf,
  finishStep,
  lastStep,
  runAgent,
  runOf,
  runUntil,
  startRun,
  stageOf,
  stepsOf,
  type Rig,
} from './rig';

let rig: Rig | undefined;
afterEach(async () => {
  await rig?.close();
  rig = undefined;
});
const open = async (...args: Parameters<typeof createRig>): Promise<Rig> =>
  (rig = await createRig(...args));

/** Desliga o gatilho que protege a identidade do passo, só para fabricar um estado corrompido que ele impede. */
async function corrupt(
  r: Rig,
  table: 'workflow_steps' | 'workflow_runs',
  sql: string,
  params: unknown[],
) {
  const guard = `${table}_guard`;
  await r.admin.query(`ALTER TABLE ${table} DISABLE TRIGGER ${guard}`);
  try {
    await r.admin.query(sql, params);
  } finally {
    await r.admin.query(`ALTER TABLE ${table} ENABLE TRIGGER ${guard}`);
  }
}

describe('estado corrompido: avisa e para, não anda às cegas', () => {
  it('passo em andamento que o playbook não conhece: erro de invariante, e a varredura registra a falha e segue', async () => {
    const r = await open();
    const broken = await startRun(r);
    const good = await startRun(r);
    await runAgent(r, good.runId);
    await corrupt(
      r,
      'workflow_steps',
      `UPDATE workflow_steps SET step_key = 'fantasma' WHERE run_id = $1`,
      [broken.runId],
    );
    await expect(r.orchestrator.advance(broken.runId)).rejects.toThrow(InvariantError);
    expect(await r.orchestrator.sweep()).toEqual({ advanced: 1, failed: 1 });
    expect((await stepsOf(r, good.runId)).map((s) => s.key)).toEqual(['intel', 'competitors']); // a boa andou
    expect(
      r.log.entries.some((e) => e.msg === 'a varredura não conseguiu avançar a execução'),
    ).toBe(true);
  });

  it('execução marcada como esperando enquanto o agente ainda trabalha: o estado se corrige sozinho', async () => {
    const r = await open();
    const { runId } = await startRun(r);
    await r.admin.query(`UPDATE workflow_runs SET state = 'waiting' WHERE id = $1`, [runId]);
    expect(await r.orchestrator.advance(runId)).toMatchObject({
      outcome: 'waiting',
      state: 'running',
    });
    expect((await runOf(r, runId)).state).toBe('running');
  });

  it('comando do dono que não se aplica vira aviso no log', async () => {
    const r = await open();
    const { productId } = await startRun(r);
    const sent = await emit(r.api, {
      type: 'run.control_requested',
      subject: { type: 'product', id: productId },
      actor: 'operator',
      payload: { runId: uuidv7(), command: 'cancel', note: '' },
    });
    await r.orchestrator.handleEvent(await loadEvent(r.pool, sent.id));
    expect(r.log.entries.some((e) => e.msg === 'comando do dono ignorado')).toBe(true);
  });
});

describe('tarefas e propostas com defeito', () => {
  it('tarefa que falhou sem texto de erro: o passo falha sem mensagem e tenta de novo', async () => {
    const r = await open();
    const { runId } = await startRun(r);
    const step = await lastStep(r, runId);
    const product = (await r.admin.query<{ id: string }>('SELECT id FROM products')).rows[0]?.id;
    await r.agents.query(
      `INSERT INTO agent_tasks (id, step_id, product_id, agent, model, prompt_version, input, status, finished_at)
       VALUES (gen_random_uuid(), $1, $2, 'A1', 'sonnet', $3, '{}', 'error', now())`,
      [step.id, product, 'f'.repeat(64)],
    );
    await r.orchestrator.advance(runId);
    const steps = await stepsOf(r, runId);
    expect(steps[0]).toMatchObject({
      status: 'failed',
      outcome: { failure: 'error', message: '' },
    });
    expect(steps[1]).toMatchObject({ key: 'intel', attempt: 2 });
  });

  it('proposta negada sem registro da decisão, e proposta que sumiu: BLOCKED com o motivo', async () => {
    const r = await open();
    const denied = await startRun(r);
    await runUntil(r, denied.runId, 'publish');
    const proposalId = (
      await r.admin.query<{ id: string }>(
        "SELECT id FROM proposals WHERE run_id = $1 AND action_type = 'shopify.publish_page'",
        [denied.runId],
      )
    ).rows[0]?.id;
    await r.api.query(`UPDATE proposals SET status = 'denied' WHERE id = $1`, [proposalId]);
    await r.orchestrator.advance(denied.runId);
    expect(await runOf(r, denied.runId)).toMatchObject({ block_reason: 'proposal_denied' });
    const reason = String(
      (await eventsOf(r, 'product.stage.changed', denied.productId)).at(-1)?.payload.reason,
    );
    expect(reason).toBe('A política negou a proposta.');

    const gone = await startRun(r);
    await runUntil(r, gone.runId, 'publish');
    await r.pool.query(
      `UPDATE workflow_steps SET outcome = jsonb_build_object('proposalId', $2::text) WHERE run_id = $1 AND step_key = 'publish'`,
      [gone.runId, uuidv7()],
    );
    await r.orchestrator.advance(gone.runId);
    expect(await runOf(r, gone.runId)).toMatchObject({ block_reason: 'proposal_failed' });
  });

  it('sem página (HTML) para publicar, a proposta não nasce: BLOCKED por needs_unmet', async () => {
    const r = await open();
    const { productId, runId } = await startRun(r);
    await runUntil(r, runId, 'audit');
    await r.admin.query(
      `UPDATE workflow_steps SET output_artifact = NULL WHERE run_id = $1 AND step_key = 'page'`,
      [runId],
    );
    await finishStep(r, runId, { verdict: 'PASS' });
    expect(await runOf(r, runId)).toMatchObject({ state: 'blocked', block_reason: 'needs_unmet' });
    expect(await stageOf(r, productId)).toBe('BLOCKED');
    expect(
      String((await eventsOf(r, 'product.stage.changed', productId)).at(-1)?.payload.reason),
    ).toContain('Não há página (HTML) para publicar');
    expect(
      (await r.admin.query("SELECT 1 FROM proposals WHERE action_type = 'shopify.publish_page'"))
        .rowCount,
    ).toBe(0);
  });

  it('ação de proposta sem contrato (um playbook montado à mão, que o carregador recusaria) para a execução', async () => {
    const real = compilePlaybook(PLAYBOOK_TEXT, 'real.yaml');
    const steps = real.definition.steps.map((s) =>
      s.kind === 'proposal' ? { ...s, action: 'tiktok.launch_ad' } : s,
    );
    const forged: LoadedPlaybook = { ...real, definition: { ...real.definition, steps } };
    const r = await open({ playbooks: new PlaybookRegistry([forged]) });
    const { runId } = await startRun(r);
    await runUntil(r, runId, 'audit');
    await finishStep(r, runId, { verdict: 'PASS' });
    expect(await runOf(r, runId)).toMatchObject({ state: 'blocked', block_reason: 'needs_unmet' });
  });
});

const TEST_AUDIT = `
id: PLB-TEST-001
version: 1.0.0
subject: product
trigger: { event: product.submitted }
sla_minutes: 30
max_cost_usd: 1.00
steps:
  - key: audit
    kind: agent
    agent: A5
    stage: AUDIT
    branches:
      PASS: fim
      REWORK: { goto: audit, max: 1, then: parada }
      BLOCK: parada
  - key: fim
    kind: terminal
    stage: ARCHIVED
  - key: parada
    kind: terminal
    stage: BLOCKED
`;

const TEST_SHORT = `
id: PLB-TEST-002
version: 1.0.0
subject: product
trigger: { event: product.submitted }
sla_minutes: 30
max_cost_usd: 1.00
steps:
  - key: research
    kind: agent
    agent: A2
    stage: RESEARCH
    output: evidence_pack
  - key: block
    kind: terminal
    stage: BLOCKED
`;

describe('formatos de playbook que o do repositório não usa', () => {
  it('terminal que não bloqueia encerra a execução como `done`; o Auditor pode voltar ao mesmo passo até o limite', async () => {
    const r = await open({
      playbooks: new PlaybookRegistry([compilePlaybook(TEST_AUDIT, 'audit.yaml')]),
    });
    const passing = await startRun(r);
    await finishStep(r, passing.runId, { verdict: 'PASS' });
    const run = await runOf(r, passing.runId);
    expect(run).toMatchObject({ state: 'done', current_step: 'fim', block_reason: null });
    expect(run.ended_at).not.toBeNull();
    expect(await stageOf(r, passing.productId)).toBe('ARCHIVED');
    expect(
      String(
        (await eventsOf(r, 'product.stage.changed', passing.productId)).at(-1)?.payload.reason,
      ),
    ).toBe('execução encerrada em "fim"');

    const looping = await startRun(r);
    await finishStep(r, looping.runId, { verdict: 'REWORK' });
    expect(await lastStep(r, looping.runId)).toMatchObject({ key: 'audit', attempt: 2 }); // volta ao mesmo passo
    await finishStep(r, looping.runId, { verdict: 'REWORK' });
    expect(await runOf(r, looping.runId)).toMatchObject({
      state: 'blocked',
      block_reason: 'rework_limit',
    });
    expect((await agentJobs(r)).length).toBeGreaterThanOrEqual(3);
  });

  it('o último passo que trabalha termina e a execução está pronta, sem mexer no estágio', async () => {
    const r = await open({
      playbooks: new PlaybookRegistry([compilePlaybook(TEST_SHORT, 'short.yaml')]),
    });
    const { productId, runId } = await startRun(r);
    await finishStep(r, runId);
    expect(await runOf(r, runId)).toMatchObject({ state: 'done', current_step: 'research' });
    expect(await stageOf(r, productId)).toBe('RESEARCH');
  });
});
