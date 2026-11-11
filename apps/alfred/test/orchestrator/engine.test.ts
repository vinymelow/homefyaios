/**
 * T-202 — o orquestrador de ponta a ponta, contra Postgres e pg-boss reais (agentes simulados pelo papel `agents_rw`).
 *
 *   §7.3  `advance` é idempotente e trava a linha: dois workers não criam passo duplicado;
 *   §7.4  retentativas (saída inválida 1×; erro transitório 3× com 30 s, 2 min e 8 min), orçamento, teto de custo, SLA;
 *   INV-003 / INV-009  cada mudança de estágio e cada proposta carregam o evento no Ledger, na mesma transação;
 *   INV-011  o padrão seguro é parar: vetos, falhas e teto levam a BLOCKED, e a proposta que expira não publica nada.
 */
import { raiseKillswitch } from '@homefy/db';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { Orchestrator } from '../../src/orchestrator/engine';
import { loadPlaybooks } from '../../src/orchestrator/playbook-loader';
import {
  INTAKE,
  agentJobs,
  creativeKit,
  decideCompetitors,
  createRig,
  eventsOf,
  finishStep,
  lastStep,
  playbookVariant,
  runAgent,
  runOf,
  runUntil,
  seedProduct,
  stageOf,
  startRun,
  stepsOf,
  submit,
  type Rig,
} from './rig';

let rig: Rig;
beforeEach(async () => {
  rig = await createRig();
});
afterEach(async () => {
  await rig.close();
});

const count = async (sql: string, params: unknown[] = []): Promise<number> =>
  Number((await rig.admin.query<{ n: string }>(sql, params)).rows[0]?.n);

describe('o início da execução', () => {
  it('cria a execução, leva o produto a INTAKE e ao primeiro passo, e enfileira a tarefa do A1', async () => {
    const productId = await seedProduct(rig);
    const event = await submit(rig, productId);
    const result = await rig.orchestrator.startFromEvent(event);
    expect(result).toMatchObject({ started: true });
    const runId = (result as { runId: string }).runId;

    const run = await runOf(rig, runId);
    expect(run).toMatchObject({ state: 'running', current_step: 'intel', block_reason: null });
    expect(run.correlation_id).toBe(event.correlation_id); // o fluxo inteiro leva o mesmo id
    expect(run.context).toMatchObject({ startedByEvent: event.id, intake: INTAKE });
    // O prazo (SLA) é de 60 minutos a partir de agora.
    const minutes = await count(
      `SELECT round(extract(epoch FROM (sla_due_at - started_at)) / 60) AS n FROM workflow_runs WHERE id = $1`,
      [runId],
    );
    expect(minutes).toBe(60);

    expect(await stageOf(rig, productId)).toBe('INTELLIGENCE');
    const stages = await eventsOf(rig, 'product.stage.changed', productId);
    expect(stages.map((e) => [e.payload.from, e.payload.to, e.actor])).toEqual([
      ['SUBMITTED', 'INTAKE', 'system'],
      ['INTAKE', 'INTELLIGENCE', 'system'],
    ]);
    expect(stages[0]?.payload.reason).toBe('playbook PLB-SALES-001 iniciado');
    expect(stages.every((e) => e.correlation_id === event.correlation_id)).toBe(true);

    const steps = await stepsOf(rig, runId);
    expect(steps).toMatchObject([{ key: 'intel', attempt: 1, seq: 1, status: 'queued' }]);
    const jobs = await agentJobs(rig);
    expect(jobs).toHaveLength(1);
    expect(jobs[0]).toMatchObject({ singleton_key: steps[0]?.id, delay_seconds: 0 });
    expect(jobs[0]?.data).toMatchObject({
      runId,
      stepKey: 'intel',
      attempt: 1,
      agent: 'A1',
      productId,
      inputs: [],
      retryNote: null,
      reworkOfTask: null,
      intake: INTAKE,
    });
  });

  it('o mesmo evento nunca inicia duas execuções (idempotente), nem o envio repetido com uma ativa', async () => {
    const productId = await seedProduct(rig);
    const event = await submit(rig, productId);
    const first = await rig.orchestrator.startFromEvent(event);
    const again = await rig.orchestrator.startFromEvent(event);
    expect(again).toMatchObject({ started: false, reason: 'already_started' });
    expect((again as { runId: string }).runId).toBe((first as { runId: string }).runId);

    const second = await submit(rig, productId); // outro envio do mesmo produto, com a execução ainda ativa
    expect(await rig.orchestrator.startFromEvent(second)).toEqual({
      started: false,
      reason: 'active_run_exists',
    });
    expect(await count('SELECT count(*) AS n FROM workflow_runs')).toBe(1);
    expect(await count('SELECT count(*) AS n FROM workflow_steps')).toBe(1);
    expect(await agentJobs(rig)).toHaveLength(1);
  });

  it('assunto que não é UUID, evento sem playbook e produto inexistente', async () => {
    const productId = await seedProduct(rig);
    const event = await submit(rig, productId);
    expect(
      await rig.orchestrator.startFromEvent({ ...event, subject_id: 'gid://shopify/Product/1' }),
    ).toEqual({
      started: false,
      reason: 'bad_subject',
    });
    expect(await rig.orchestrator.startFromEvent({ ...event, type: 'catalog.synced' })).toEqual({
      started: false,
      reason: 'no_playbook',
    });
    const ghost = '0197a5c0-0000-7000-8000-0000000000ff';
    // O envio grava produto e evento juntos: produto ausente é defeito (o job tenta de novo), nunca execução sem produto.
    await expect(rig.orchestrator.startFromEvent({ ...event, subject_id: ghost })).rejects.toThrow(
      /não existe/,
    );
    expect(await count('SELECT count(*) AS n FROM workflow_runs')).toBe(0);
  });

  it('produto que já estava em INTAKE (importado da loja) não repete a mudança de estágio', async () => {
    const productId = await seedProduct(rig);
    await rig.admin.query(`UPDATE products SET stage = 'INTAKE' WHERE id = $1`, [productId]);
    const result = await rig.orchestrator.startFromEvent(await submit(rig, productId));
    expect(result.started).toBe(true);
    const stages = await eventsOf(rig, 'product.stage.changed', productId);
    expect(stages.map((e) => e.payload.to)).toEqual(['INTELLIGENCE']);
  });
});

describe('o fluxo feliz até a proposta (A1 a A5, política e dono)', () => {
  it('cada tarefa que termina leva ao passo seguinte, com as entradas certas e os estágios do pipeline', async () => {
    const { productId, runId } = await startRun(rig);
    const expected = [
      ['intel', 'INTELLIGENCE', []],
      ['competitors', 'RESEARCH', ['intel_brief']],
      ['research', 'RESEARCH', ['evidence_pack', 'intel_brief']],
      ['copy', 'COPY', ['evidence_pack', 'intel_brief']],
      ['page', 'PAGE_BUILD', ['copy']],
      ['audit', 'AUDIT', ['html', 'intel_brief']],
    ] as const;
    for (const [key, stage, inputKinds] of expected) {
      // A porta dos concorrentes (D-20): depois de listar, o dono marca quais seguir e só então o A2 extrai.
      if (key === 'research') {
        expect(await lastStep(rig, runId)).toMatchObject({
          key: 'approve_competitors',
          status: 'waiting',
        });
        await decideCompetitors(rig, runId);
      }
      const step = await lastStep(rig, runId);
      expect(step).toMatchObject({ key, status: 'queued' });
      expect(await stageOf(rig, productId)).toBe(stage);
      const job = (await agentJobs(rig)).find((j) => j.singleton_key === step.id);
      const kinds = ((job?.data.inputs ?? []) as { kind: string }[]).map((i) => i.kind).sort();
      expect(kinds).toEqual([...inputKinds].sort());
      await finishStep(rig, runId, { verdict: 'PASS' });
    }
    const steps = await stepsOf(rig, runId);
    expect(steps.map((s) => [s.key, s.status])).toEqual([
      ['intel', 'succeeded'],
      ['competitors', 'succeeded'],
      ['approve_competitors', 'succeeded'],
      ['research', 'succeeded'],
      ['copy', 'succeeded'],
      ['assets', 'succeeded'], // sem provedor de imagem o motor termina na hora (M5b, INV-011)
      ['approve_assets', 'succeeded'],
      ['page', 'succeeded'],
      ['audit', 'succeeded'],
      ['publish', 'waiting'],
    ]);
    // A saída de cada passo é o artefato do agente (o A5 não gera artefato: a saída dele é o veredicto).
    expect([0, 1, 3, 4, 7].every((i) => steps[i]?.output_artifact !== null)).toBe(true);
    expect(steps[2]).toMatchObject({ output_artifact: null }); // a porta dos concorrentes não gera artefato
    expect(steps[5]).toMatchObject({ output_artifact: null }); // os motores dos ativos tampouco
    expect(steps[6]).toMatchObject({ output_artifact: null });
    expect(steps[8]).toMatchObject({ output_artifact: null, outcome: { verdict: 'PASS' } });
  });

  it('o PASS cria a proposta de publicar como `system`, com o evento no Ledger, e a execução espera (sem consumir worker)', async () => {
    const { productId, runId } = await startRun(rig);
    await runUntil(rig, runId, 'publish');

    const run = await runOf(rig, runId);
    expect(run).toMatchObject({ state: 'waiting', current_step: 'publish' });
    expect(await stageOf(rig, productId)).toBe('STAGED');

    const { rows } = await rig.admin.query(
      `SELECT id, run_id, agent_task_id, proposed_by, action_type, target, payload, rationale, risk,
              money_at_risk_cents, status, expires_at > now() + interval '23 hours' AS ttl_ok
         FROM proposals WHERE action_type = 'shopify.publish_page'`,
    );
    expect(rows).toHaveLength(1);
    const proposal = rows[0];
    expect(proposal).toMatchObject({
      run_id: runId,
      agent_task_id: null,
      proposed_by: 'system',
      action_type: 'shopify.publish_page',
      risk: 'low',
      money_at_risk_cents: 0,
      status: 'pending_policy',
      ttl_ok: true,
    });
    // O produto destes testes já existe na loja (padrão de `seedProduct`); o que não existe segue o caminho do rascunho (ADR-059).
    expect(proposal.target).toEqual({
      type: 'product',
      productId,
      shopifyGid: expect.stringMatching(/^gid:\/\/shopify\/Product\/\d+$/),
    });
    const html = await count(`SELECT count(*) AS n FROM artifacts WHERE kind = 'html'`);
    expect(html).toBe(1);
    expect(proposal.payload.productId).toBe(productId);
    expect(proposal.rationale).toContain('PASS');

    const created = await eventsOf(rig, 'proposal.created', proposal.id);
    expect(created).toHaveLength(1);
    expect(created[0]).toMatchObject({
      actor: 'system',
      correlation_id: run.correlation_id,
      payload: { proposalId: proposal.id, actionType: 'shopify.publish_page', risk: 'low' },
    });
    const step = await lastStep(rig, runId);
    expect(step).toMatchObject({
      key: 'publish',
      status: 'waiting',
      outcome: { proposalId: proposal.id },
    });
  });

  it('o veredicto PASS dá os rascunhos de cópia e de página como auditados', async () => {
    const { runId } = await startRun(rig);
    await runUntil(rig, runId, 'publish');
    const { rows } = await rig.admin.query<{ kind: string; status: string }>(
      `SELECT kind, status FROM artifacts WHERE kind IN ('copy', 'html') ORDER BY kind`,
    );
    expect(rows).toEqual([
      { kind: 'copy', status: 'audited' },
      { kind: 'html', status: 'audited' },
    ]);
  });

  it('enquanto a política e o dono não decidem, nada anda; aprovada, a proposta espera o executor (M3) e NADA é publicado', async () => {
    const { productId, runId } = await startRun(rig);
    await runUntil(rig, runId, 'publish');
    const proposalId = (
      await rig.admin.query<{ id: string }>(
        "SELECT id FROM proposals WHERE action_type = 'shopify.publish_page'",
      )
    ).rows[0]?.id as string;
    const before = await count('SELECT count(*) AS n FROM events');

    for (const status of ['awaiting_approval', 'approved']) {
      await rig.api.query(`UPDATE proposals SET status = $2::proposal_status WHERE id = $1`, [
        proposalId,
        status,
      ]);
      expect(await rig.orchestrator.advance(runId)).toMatchObject({
        outcome: 'waiting',
        state: 'waiting',
      });
    }
    expect(await count('SELECT count(*) AS n FROM events')).toBe(before); // esperar não grava nada
    expect(await stageOf(rig, productId)).toBe('STAGED'); // e o produto NÃO foi publicado
    expect((await runOf(rig, runId)).state).toBe('waiting');
  });

  it('quando o executor concluir a proposta (M3), a execução termina e o produto vai para PUBLISHED', async () => {
    const { productId, runId } = await startRun(rig);
    await runUntil(rig, runId, 'publish');
    const proposalId = (
      await rig.admin.query<{ id: string }>(
        "SELECT id FROM proposals WHERE action_type = 'shopify.publish_page'",
      )
    ).rows[0]?.id as string;
    // O executor ainda não existe no M2: o banco de teste faz o papel dele, passando só por transições válidas.
    for (const status of ['awaiting_approval', 'approved', 'executing', 'executed']) {
      await rig.admin.query(`UPDATE proposals SET status = $2::proposal_status WHERE id = $1`, [
        proposalId,
        status,
      ]);
    }
    expect(await rig.orchestrator.advance(runId)).toEqual({ outcome: 'completed', state: 'done' });
    const run = await runOf(rig, runId);
    expect(run).toMatchObject({ state: 'done', current_step: 'publish', block_reason: null });
    expect(run.ended_at).not.toBeNull();
    expect(await stageOf(rig, productId)).toBe('PUBLISHED');
    expect((await lastStep(rig, runId)).status).toBe('succeeded');
    // Execução concluída é definitiva: advance não faz mais nada.
    expect(await rig.orchestrator.advance(runId)).toEqual({ outcome: 'inactive' });
  });
});

describe('dois workers não criam passo duplicado (§7.3, T-202)', () => {
  it('advance simultâneo da mesma execução cria exatamente um passo e um job', async () => {
    const { runId } = await startRun(rig);
    await runAgent(rig, runId); // o A1 terminou; vários workers recebem o aviso ao mesmo tempo
    const results = await Promise.all(
      Array.from({ length: 8 }, () => rig.orchestrator.advance(runId)),
    );

    const started = results.filter((r) => r.outcome === 'started');
    expect(started).toHaveLength(1);
    expect(results.filter((r) => r.outcome === 'waiting')).toHaveLength(7);
    const steps = await stepsOf(rig, runId);
    expect(steps.map((s) => s.key)).toEqual(['intel', 'competitors']);
    expect(await agentJobs(rig)).toHaveLength(2);
  });

  it('o mesmo vale para duas instâncias do orquestrador (dois processos) com conexões próprias', async () => {
    const { runId } = await startRun(rig);
    await runAgent(rig, runId);
    const second = new Orchestrator({
      pool: rig.db.pool('scheduler_rw'),
      jobs: rig.queue,
      playbooks: loadPlaybooks(),
      ...creativeKit(),
    });
    const results = await Promise.all([
      rig.orchestrator.advance(runId),
      second.advance(runId),
      rig.orchestrator.advance(runId),
      second.advance(runId),
    ]);
    expect(results.filter((r) => r.outcome === 'started')).toHaveLength(1);
    expect((await stepsOf(rig, runId)).map((s) => s.key)).toEqual(['intel', 'competitors']);
  });

  it('o banco recusa o passo duplicado mesmo que o código erre (UNIQUE run, passo, tentativa)', async () => {
    const { runId } = await startRun(rig);
    await expect(
      rig.pool.query(
        `INSERT INTO workflow_steps (id, run_id, step_key, attempt, seq, status)
         VALUES (gen_random_uuid(), $1, 'intel', 1, 2, 'queued')`,
        [runId],
      ),
    ).rejects.toThrow(/duplicate key|workflow_steps_run_id_step_key_attempt_key/);
  });
});

describe('falha transitória: 3 retentativas, 30 s, 2 min e 8 min (§7.4, T-202)', () => {
  it('cada erro cria uma nova tentativa com a espera certa; a quarta falha leva a BLOCKED', async () => {
    const { productId, runId } = await startRun(rig);
    for (const delay of [30, 120, 480]) {
      await finishStep(rig, runId, { status: 'error', error: 'rede caiu' });
      const step = await lastStep(rig, runId);
      expect(step).toMatchObject({ key: 'intel', status: 'queued' });
      const job = (await agentJobs(rig)).find((j) => j.singleton_key === step.id);
      expect(job?.delay_seconds).toBe(delay);
    }
    const steps = await stepsOf(rig, runId);
    expect(steps.map((s) => [s.attempt, s.status])).toEqual([
      [1, 'failed'],
      [2, 'failed'],
      [3, 'failed'],
      [4, 'queued'],
    ]);
    expect(steps[0]?.outcome).toMatchObject({ failure: 'error', message: 'rede caiu' });

    await finishStep(rig, runId, { status: 'error', error: 'rede caiu de novo' });
    expect(await rig.orchestrator.advance(runId)).toEqual({ outcome: 'inactive' });
    const run = await runOf(rig, runId);
    expect(run).toMatchObject({ state: 'blocked', block_reason: 'error', current_step: 'block' });
    expect(run.ended_at).toBeNull(); // bloqueada não é final: o dono pode repetir ou cancelar
    expect(await stageOf(rig, productId)).toBe('BLOCKED');
    const stage = (await eventsOf(rig, 'product.stage.changed', productId)).at(-1);
    expect(stage?.payload).toMatchObject({ from: 'INTELLIGENCE', to: 'BLOCKED' });
    expect(String(stage?.payload.reason)).toContain('rede caiu de novo');
    expect(await agentJobs(rig)).toHaveLength(4);
  });
});

describe('saída inválida, orçamento e teto de custo', () => {
  it('saída inválida: uma nova tentativa com a mensagem de validação; na segunda, BLOCKED', async () => {
    const { runId } = await startRun(rig);
    await finishStep(rig, runId, { status: 'invalid_output', error: 'faltou o campo facts' });
    const retry = await lastStep(rig, runId);
    expect(retry).toMatchObject({ key: 'intel', attempt: 2, status: 'queued' });
    const job = (await agentJobs(rig)).find((j) => j.singleton_key === retry.id);
    expect(job?.data.retryNote).toBe('faltou o campo facts');
    expect(job?.delay_seconds).toBe(0);

    await finishStep(rig, runId, { status: 'invalid_output', error: 'ainda sem facts' });
    expect(await runOf(rig, runId)).toMatchObject({
      state: 'blocked',
      block_reason: 'invalid_output',
    });
  });

  it('estouro de orçamento: sem nova tentativa, a execução vai para BLOCKED e o dono é avisado (estágio + motivo)', async () => {
    const { productId, runId } = await startRun(rig);
    await finishStep(rig, runId, { status: 'budget_exceeded', error: 'US$ 0,40 de US$ 0,40' });
    expect(await runOf(rig, runId)).toMatchObject({
      state: 'blocked',
      block_reason: 'budget_exceeded',
    });
    expect(await stepsOf(rig, runId)).toHaveLength(1);
    expect(await stageOf(rig, productId)).toBe('BLOCKED');
    const reason = String(
      (await eventsOf(rig, 'product.stage.changed', productId)).at(-1)?.payload.reason,
    );
    expect(reason).toContain('estourou o orçamento');
  });

  it('teto de custo do fluxo (US$ 3,50): chegando nele, o próximo passo não nasce e a execução vai para BLOCKED', async () => {
    const { runId } = await startRun(rig);
    await finishStep(rig, runId, { cost: 3_499_999 }); // um micro-dólar abaixo do teto: o fluxo continua
    expect((await lastStep(rig, runId)).key).toBe('competitors');
    await finishStep(rig, runId, { cost: 1 }); // agora o gasto é exatamente o teto
    expect(await runOf(rig, runId)).toMatchObject({ state: 'blocked', block_reason: 'cost_cap' });
    expect((await stepsOf(rig, runId)).map((s) => s.key)).toEqual(['intel', 'competitors']);
  });

  it('tarefa ainda rodando: o passo passa a `running` e a execução espera', async () => {
    const { runId } = await startRun(rig);
    await runAgent(rig, runId, { stillRunning: true });
    expect(await rig.orchestrator.advance(runId)).toMatchObject({
      outcome: 'waiting',
      state: 'running',
    });
    const step = await lastStep(rig, runId);
    expect(step.status).toBe('running');
    // Avançar de novo não muda nada.
    expect(await rig.orchestrator.advance(runId)).toMatchObject({ outcome: 'waiting' });
    expect((await stepsOf(rig, runId)).length).toBe(1);
  });

  it('tarefa que terminou "com sucesso" sem registrar o artefato do contrato conta como erro (e tenta de novo)', async () => {
    const { runId } = await startRun(rig);
    const step = await lastStep(rig, runId);
    // Um runtime defeituoso: fecha a tarefa sem gravar o artefato que o A1 deve produzir.
    await rig.agents.query(
      `INSERT INTO agent_tasks (id, step_id, product_id, agent, model, prompt_version, input, status, output, finished_at)
       SELECT gen_random_uuid(), $1, $2, 'A1', 'sonnet', $3, '{}', 'succeeded', '{}', now()`,
      [
        step.id,
        (await rig.admin.query<{ id: string }>('SELECT id FROM products')).rows[0]?.id,
        'f'.repeat(64),
      ],
    );
    await rig.orchestrator.advance(runId);
    const steps = await stepsOf(rig, runId);
    expect(steps[0]).toMatchObject({ status: 'failed', outcome: { failure: 'error' } });
    expect(steps[1]).toMatchObject({ key: 'intel', attempt: 2, status: 'queued' });
  });
});

describe('o Auditor: REWORK volta ao redator no máximo 2 vezes; BLOCK para (§7.1)', () => {
  const toAudit = async (): Promise<{ productId: string; runId: string }> => {
    const run = await startRun(rig);
    await runUntil(rig, run.runId, 'audit');
    return run;
  };
  const redo = async (runId: string): Promise<void> => {
    await finishStep(rig, runId); // copy
    await finishStep(rig, runId); // page
  };

  it('REWORK refaz a cópia (tentativa 2) apontando o veredicto do Auditor, e a página vai de novo ao Auditor', async () => {
    const { productId, runId } = await toAudit();
    const auditTask = await finishStep(rig, runId, { verdict: 'REWORK' });
    const step = await lastStep(rig, runId);
    expect(step).toMatchObject({ key: 'copy', attempt: 2, status: 'queued' });
    expect(await stageOf(rig, productId)).toBe('COPY');
    const job = (await agentJobs(rig)).find((j) => j.singleton_key === step.id);
    expect(job?.data).toMatchObject({ reworkOfTask: auditTask, agent: 'A3' });
    const stage = (await eventsOf(rig, 'product.stage.changed', productId)).at(-1);
    expect(String(stage?.payload.reason)).toContain('a pedido do Auditor');

    // Os rascunhos reprovados ficam `rejected`; a nova rodada gera versões novas.
    const { rows } = await rig.admin.query<{ kind: string; version: number; status: string }>(
      `SELECT kind, version, status FROM artifacts WHERE kind IN ('copy', 'html') ORDER BY kind, version`,
    );
    expect(rows).toEqual([
      { kind: 'copy', version: 1, status: 'rejected' },
      { kind: 'html', version: 1, status: 'rejected' },
    ]);
    await redo(runId);
    expect((await lastStep(rig, runId)).key).toBe('audit');
  });

  it('REWORK seguido de PASS leva à proposta, com os rascunhos da segunda rodada auditados', async () => {
    const { runId } = await toAudit();
    await finishStep(rig, runId, { verdict: 'REWORK' });
    await redo(runId);
    await finishStep(rig, runId, { verdict: 'PASS' });
    expect(await lastStep(rig, runId)).toMatchObject({ key: 'publish', status: 'waiting' });
    const { rows } = await rig.admin.query<{ kind: string; version: number; status: string }>(
      `SELECT kind, version, status FROM artifacts WHERE kind IN ('copy', 'html') ORDER BY kind, version`,
    );
    expect(rows).toEqual([
      { kind: 'copy', version: 1, status: 'rejected' },
      { kind: 'copy', version: 2, status: 'audited' },
      { kind: 'html', version: 1, status: 'rejected' },
      { kind: 'html', version: 2, status: 'audited' },
    ]);
  });

  it('duas voltas são permitidas; a terceira REWORK leva a BLOCKED por rework_limit', async () => {
    const { runId } = await toAudit();
    await finishStep(rig, runId, { verdict: 'REWORK' });
    await redo(runId);
    await finishStep(rig, runId, { verdict: 'REWORK' });
    expect(await lastStep(rig, runId)).toMatchObject({ key: 'copy', attempt: 3 });
    await redo(runId);
    await finishStep(rig, runId, { verdict: 'REWORK' });
    expect(await runOf(rig, runId)).toMatchObject({
      state: 'blocked',
      block_reason: 'rework_limit',
    });
    expect((await stepsOf(rig, runId)).filter((s) => s.key === 'audit')).toHaveLength(3);
  });

  it('BLOCK não volta: a execução para em BLOCKED por audit_block', async () => {
    const { productId, runId } = await toAudit();
    await finishStep(rig, runId, { verdict: 'BLOCK' });
    expect(await runOf(rig, runId)).toMatchObject({
      state: 'blocked',
      block_reason: 'audit_block',
    });
    expect(await stageOf(rig, productId)).toBe('BLOCKED');
    expect(await count(`SELECT count(*) AS n FROM artifacts WHERE status = 'rejected'`)).toBe(2);
    expect(
      await count("SELECT count(*) AS n FROM proposals WHERE action_type = 'shopify.publish_page'"),
    ).toBe(0); // nada chegou à política
  });

  it('Auditor que termina sem veredicto não deixa a execução andar (padrão seguro)', async () => {
    const { runId } = await toAudit();
    const step = await lastStep(rig, runId);
    const { rows } = await rig.admin.query<{ id: string }>('SELECT id FROM products');
    await rig.agents.query(
      `INSERT INTO agent_tasks (id, step_id, product_id, agent, model, prompt_version, input, status, output, finished_at)
       VALUES (gen_random_uuid(), $1, $2, 'A5', 'sonnet', $3, '{}', 'succeeded', '{"verdict":"TALVEZ"}', now())`,
      [step.id, rows[0]?.id, 'f'.repeat(64)],
    );
    await rig.orchestrator.advance(runId);
    expect(await runOf(rig, runId)).toMatchObject({
      state: 'blocked',
      block_reason: 'missing_verdict',
    });
  });
});

describe('a proposta que não vira publicação: negada, rejeitada ou expirada → BLOCKED (INV-011)', () => {
  const toProposal = async (): Promise<{
    productId: string;
    runId: string;
    proposalId: string;
  }> => {
    const run = await startRun(rig);
    await runUntil(rig, run.runId, 'publish');
    const proposalId = (
      await rig.admin.query<{ id: string }>(
        "SELECT id FROM proposals WHERE action_type = 'shopify.publish_page'",
      )
    ).rows[0]?.id as string;
    return { ...run, proposalId };
  };

  it('negada pela política: BLOCKED com as regras que decidiram no motivo', async () => {
    const { productId, runId, proposalId } = await toProposal();
    await rig.api.query(
      `INSERT INTO policy_decisions (id, proposal_id, decision, rule_ids, policy_version, facts)
       VALUES (gen_random_uuid(), $1, 'DENY', ARRAY['LIM-ADS-DAILY', 'DENY-DELETE'], '1', '{}')`,
      [proposalId],
    );
    await rig.api.query(`UPDATE proposals SET status = 'denied' WHERE id = $1`, [proposalId]);
    await rig.orchestrator.advance(runId);
    expect(await runOf(rig, runId)).toMatchObject({
      state: 'blocked',
      block_reason: 'proposal_denied',
    });
    const reason = String(
      (await eventsOf(rig, 'product.stage.changed', productId)).at(-1)?.payload.reason,
    );
    expect(reason).toContain('A política negou');
    expect(reason).toContain('LIM-ADS-DAILY, DENY-DELETE');
  });

  it.each([
    ['rejected', 'proposal_rejected', 'rejeitou'],
    ['expired', 'proposal_expired', 'nada foi feito'],
  ] as const)('%s → %s', async (status, reason, text) => {
    const { productId, runId, proposalId } = await toProposal();
    await rig.api.query(`UPDATE proposals SET status = 'awaiting_approval' WHERE id = $1`, [
      proposalId,
    ]);
    await rig.api.query(`UPDATE proposals SET status = $2::proposal_status WHERE id = $1`, [
      proposalId,
      status,
    ]);
    await rig.orchestrator.advance(runId);
    expect(await runOf(rig, runId)).toMatchObject({ state: 'blocked', block_reason: reason });
    expect(await stageOf(rig, productId)).toBe('BLOCKED');
    expect(
      String((await eventsOf(rig, 'product.stage.changed', productId)).at(-1)?.payload.reason),
    ).toContain(text);
  });

  it('proposta que o executor não conseguiu executar também para a execução', async () => {
    const { runId, proposalId } = await toProposal();
    for (const status of ['awaiting_approval', 'approved', 'executing', 'failed']) {
      await rig.admin.query(`UPDATE proposals SET status = $2::proposal_status WHERE id = $1`, [
        proposalId,
        status,
      ]);
    }
    await rig.orchestrator.advance(runId);
    expect(await runOf(rig, runId)).toMatchObject({
      state: 'blocked',
      block_reason: 'proposal_failed',
    });
  });

  it('o passo de proposta sem proposta registrada (defeito) falha em vez de esperar para sempre', async () => {
    const { runId } = await toProposal();
    await rig.pool.query(
      `UPDATE workflow_steps SET outcome = '{}'::jsonb WHERE run_id = $1 AND step_key = 'publish'`,
      [runId],
    );
    await rig.orchestrator.advance(runId);
    expect(await runOf(rig, runId)).toMatchObject({
      state: 'blocked',
      block_reason: 'proposal_failed',
    });
  });
});

describe('os eventos que acordam o orquestrador (handleEvent)', () => {
  it('agent.task.finished anda a execução; tarefa sem passo (ex.: o Alfred conversando) é ignorada', async () => {
    const { runId } = await startRun(rig);
    const taskId = await runAgent(rig, runId);
    const finished = await rig.admin.query<{ id: string }>(
      `SELECT id FROM events WHERE type = 'agent.task.finished' LIMIT 1`,
    );
    expect(finished.rows).toHaveLength(0); // o runtime simulado do teste não emite; criamos o evento como ele faria
    const sent = await (
      await import('../../src/ledger/emit')
    ).emit(rig.agents, {
      type: 'agent.task.finished',
      subject: { type: 'agent_task', id: taskId },
      actor: 'agent:A1',
      payload: {
        taskId,
        agent: 'A1',
        model: 'sonnet',
        status: 'succeeded',
        costUsdMicros: 100_000,
      },
    });
    const { loadEvent } = await import('../../src/ledger/event-job');
    await rig.orchestrator.handleEvent(await loadEvent(rig.pool, sent.id));
    expect((await lastStep(rig, runId)).key).toBe('competitors');

    // Uma tarefa que não pertence a nenhuma execução não faz nada.
    const orphan = '0197a5c0-0000-7000-8000-0000000000aa';
    const orphanEvent = await (
      await import('../../src/ledger/emit')
    ).emit(rig.agents, {
      type: 'agent.task.finished',
      subject: { type: 'agent_task', id: orphan },
      actor: 'agent:A0',
      payload: {
        taskId: orphan,
        agent: 'A0',
        model: 'haiku',
        status: 'succeeded',
        costUsdMicros: 0,
      },
    });
    await rig.orchestrator.handleEvent(await loadEvent(rig.pool, orphanEvent.id));
    expect((await stepsOf(rig, runId)).length).toBe(2);
  });

  it('policy.decided, approval.decided e approval.expired andam a execução da proposta; sem execução, são ignorados', async () => {
    const { runId } = await startRun(rig);
    await runUntil(rig, runId, 'publish');
    const { emit } = await import('../../src/ledger/emit');
    const { loadEvent } = await import('../../src/ledger/event-job');
    const proposalId = (
      await rig.admin.query<{ id: string }>(
        "SELECT id FROM proposals WHERE action_type = 'shopify.publish_page'",
      )
    ).rows[0]?.id as string;

    await rig.api.query(`UPDATE proposals SET status = 'awaiting_approval' WHERE id = $1`, [
      proposalId,
    ]);
    await rig.api.query(`UPDATE proposals SET status = 'expired' WHERE id = $1`, [proposalId]);
    const expired = await emit(rig.pool, {
      type: 'approval.expired',
      subject: { type: 'approval', id: proposalId },
      actor: 'system',
      payload: { proposalId, shortCode: 101 },
    });
    await rig.orchestrator.handleEvent(await loadEvent(rig.pool, expired.id));
    expect(await runOf(rig, runId)).toMatchObject({
      state: 'blocked',
      block_reason: 'proposal_expired',
    });

    // Proposta de outra origem (sem execução do orquestrador): nada a andar.
    const { rows } = await rig.admin.query<{ id: string }>(
      `INSERT INTO proposals (id, proposed_by, action_type, target, payload, rationale, risk, expires_at)
       VALUES (gen_random_uuid(), 'operator', 'shopify.publish_page', '{}', '{}', 'x', 'low', now() + interval '1 day')
       RETURNING id`,
    );
    const lone = rows[0]?.id as string;
    const decided = await emit(rig.api, {
      type: 'policy.decided',
      subject: { type: 'proposal', id: lone },
      actor: 'engine:E3',
      payload: { proposalId: lone, decision: 'DENY', ruleIds: ['X'] },
    });
    await rig.orchestrator.handleEvent(await loadEvent(rig.pool, decided.id));
  });

  it('um evento que o orquestrador não trata vira aviso no log, não erro', async () => {
    const productId = await seedProduct(rig);
    const event = await submit(rig, productId);
    await rig.orchestrator.handleEvent({ ...event, type: 'catalog.synced' });
    expect(rig.log.entries.some((e) => e.msg === 'evento sem tratamento no orquestrador')).toBe(
      true,
    );
  });

  it('product.submitted pelo handleEvent inicia a execução; um segundo envio ativo é registrado e ignorado', async () => {
    const productId = await seedProduct(rig);
    await rig.orchestrator.handleEvent(await submit(rig, productId));
    await rig.orchestrator.handleEvent(await submit(rig, productId));
    expect(await count('SELECT count(*) AS n FROM workflow_runs')).toBe(1);
    expect(rig.log.entries.some((e) => e.msg === 'envio não iniciou execução')).toBe(true);
  });
});

describe('o dono manda cancelar ou repetir (run.control_requested, §11.2)', () => {
  const control = async (
    productId: string,
    runId: string,
    command: 'cancel' | 'retry',
    note = '',
  ) => {
    const { emit } = await import('../../src/ledger/emit');
    const { loadEvent } = await import('../../src/ledger/event-job');
    const sent = await emit(rig.api, {
      type: 'run.control_requested',
      subject: { type: 'product', id: productId },
      actor: 'operator',
      payload: { runId, command, note },
    });
    return rig.orchestrator.control(await loadEvent(rig.pool, sent.id));
  };

  it('cancelar uma execução em andamento: passos abertos falham, o produto vai para BLOCKED e ela vira definitiva', async () => {
    const { productId, runId } = await startRun(rig);
    expect(await control(productId, runId, 'cancel', 'mudei de ideia')).toEqual({
      applied: true,
      command: 'cancel',
    });
    const run = await runOf(rig, runId);
    expect(run.state).toBe('cancelled');
    expect(run.ended_at).not.toBeNull();
    expect(run.context.cancelled).toMatchObject({ note: 'mudei de ideia' });
    expect((await lastStep(rig, runId)).status).toBe('failed');
    expect(await stageOf(rig, productId)).toBe('BLOCKED');
    expect(
      String((await eventsOf(rig, 'product.stage.changed', productId)).at(-1)?.payload.reason),
    ).toContain('cancelada por você: mudei de ideia');
    // O agente que ainda estava trabalhando termina depois: nada anda numa execução cancelada.
    await runAgent(rig, runId);
    expect(await rig.orchestrator.advance(runId)).toEqual({ outcome: 'inactive' });
    expect(await control(productId, runId, 'cancel')).toEqual({
      applied: false,
      reason: 'not_active',
    });
    // INV-009 · o orquestrador responde ao pedido e a resposta fica no Ledger: primeiro "cumprido", depois "recusado, e por quê".
    const answers = await eventsOf(rig, 'run.control_resolved', productId);
    expect(answers.map((e) => e.payload)).toEqual([
      { runId, command: 'cancel', applied: true, reason: null },
      { runId, command: 'cancel', applied: false, reason: 'not_active' },
    ]);
    expect(answers.every((e) => e.actor === 'system')).toBe(true);
  });

  it('cancelar uma execução bloqueada (já em BLOCKED) e uma que espera a aprovação', async () => {
    const blocked = await startRun(rig);
    await finishStep(rig, blocked.runId, { status: 'budget_exceeded' });
    const stagesBefore = (await eventsOf(rig, 'product.stage.changed', blocked.productId)).length;
    expect(await control(blocked.productId, blocked.runId, 'cancel')).toMatchObject({
      applied: true,
    });
    expect((await runOf(rig, blocked.runId)).state).toBe('cancelled');
    // O estágio já era BLOCKED: nenhum `product.stage.changed`. Sem a resposta ao pedido, o Ledger (e a tela) não saberiam.
    expect((await eventsOf(rig, 'product.stage.changed', blocked.productId)).length).toBe(
      stagesBefore,
    );
    expect(
      (await eventsOf(rig, 'run.control_resolved', blocked.productId)).map((e) => e.payload),
    ).toEqual([{ runId: blocked.runId, command: 'cancel', applied: true, reason: null }]);

    const waiting = await startRun(rig);
    await runUntil(rig, waiting.runId, 'publish');
    expect((await runOf(rig, waiting.runId)).state).toBe('waiting');
    expect(await control(waiting.productId, waiting.runId, 'cancel')).toMatchObject({
      applied: true,
    });
    expect((await runOf(rig, waiting.runId)).state).toBe('cancelled');
    expect((await lastStep(rig, waiting.runId)).status).toBe('failed');
  });

  it('repetir uma execução bloqueada por falha cria uma tentativa nova do mesmo passo, com as contagens zeradas', async () => {
    const { productId, runId } = await startRun(rig);
    for (let i = 0; i < 4; i += 1) await finishStep(rig, runId, { status: 'error', error: 'rede' });
    expect((await runOf(rig, runId)).state).toBe('blocked');

    expect(await control(productId, runId, 'retry', 'a rede voltou')).toEqual({
      applied: true,
      command: 'retry',
    });
    const run = await runOf(rig, runId);
    expect(run).toMatchObject({ state: 'running', block_reason: null, current_step: 'intel' });
    expect(run.context.floorSeq).toBe(4);
    expect(run.context.retries).toMatchObject([{ step: 'intel', note: 'a rede voltou' }]);
    expect(await lastStep(rig, runId)).toMatchObject({
      key: 'intel',
      attempt: 5,
      status: 'queued',
    });
    expect(await stageOf(rig, productId)).toBe('INTELLIGENCE');

    // Um erro agora é o primeiro depois da ordem do dono: tem direito às retentativas de novo (30 s).
    await finishStep(rig, runId, { status: 'error' });
    const step = await lastStep(rig, runId);
    expect(step).toMatchObject({ attempt: 6 });
    expect((await agentJobs(rig)).find((j) => j.singleton_key === step.id)?.delay_seconds).toBe(30);
  });

  it('repetir depois de um veto do Auditor reaudita; depois de proposta rejeitada, cria uma proposta nova', async () => {
    const audit = await startRun(rig);
    await runUntil(rig, audit.runId, 'audit');
    await finishStep(rig, audit.runId, { verdict: 'BLOCK' });
    expect(await control(audit.productId, audit.runId, 'retry')).toMatchObject({ applied: true });
    expect(await lastStep(rig, audit.runId)).toMatchObject({
      key: 'audit',
      attempt: 2,
      status: 'queued',
    });

    const proposed = await startRun(rig);
    await runUntil(rig, proposed.runId, 'publish');
    const first = (
      await rig.admin.query<{ id: string }>(
        "SELECT id FROM proposals WHERE run_id = $1 AND action_type = 'shopify.publish_page'",
        [proposed.runId],
      )
    ).rows[0]?.id as string;
    await rig.api.query(`UPDATE proposals SET status = 'awaiting_approval' WHERE id = $1`, [first]);
    await rig.api.query(`UPDATE proposals SET status = 'rejected' WHERE id = $1`, [first]);
    await rig.orchestrator.advance(proposed.runId);
    expect(await control(proposed.productId, proposed.runId, 'retry')).toMatchObject({
      applied: true,
    });
    expect(
      await count(
        "SELECT count(*) AS n FROM proposals WHERE run_id = $1 AND action_type = 'shopify.publish_page'",
        [proposed.runId],
      ),
    ).toBe(2);
    expect((await runOf(rig, proposed.runId)).state).toBe('waiting');
  });

  it('o que não dá para fazer é recusado, sem efeito: execução desconhecida, de outro produto, não bloqueada, teto de custo', async () => {
    const { productId, runId } = await startRun(rig);
    expect(await control(productId, runId, 'retry')).toEqual({
      applied: false,
      reason: 'not_blocked',
    });
    expect(await control(productId, '0197a5c0-0000-7000-8000-0000000000ee', 'cancel')).toEqual({
      applied: false,
      reason: 'unknown_run',
    });
    const other = await seedProduct(rig, 'Outro produto');
    expect(await control(other, runId, 'cancel')).toEqual({
      applied: false,
      reason: 'wrong_product',
    });
    expect((await runOf(rig, runId)).state).toBe('running');

    await finishStep(rig, runId, { cost: 3_500_000 });
    expect((await runOf(rig, runId)).block_reason).toBe('cost_cap');
    expect(await control(productId, runId, 'retry')).toEqual({
      applied: false,
      reason: 'cost_cap',
    });
    // Cada recusa deixa a sua razão no Ledger, no assunto do produto que pediu (o de outra execução não é tocado).
    expect(
      (await eventsOf(rig, 'run.control_resolved', productId)).map((e) => e.payload.reason),
    ).toEqual(['not_blocked', 'unknown_run', 'cost_cap']);
    expect(
      (await eventsOf(rig, 'run.control_resolved', other)).map((e) => e.payload.reason),
    ).toEqual(['wrong_product']);
  });

  it('bloqueada sem nenhum passo tentado não tem o que repetir', async () => {
    const { productId, runId } = await startRun(rig);
    await rig.admin.query(`DELETE FROM agent_tasks`); // nada
    await rig.admin.query(
      `UPDATE workflow_runs SET state = 'blocked', block_reason = 'error' WHERE id = $1`,
      [runId],
    );
    await rig.admin.query(`DELETE FROM workflow_steps WHERE run_id = $1`, [runId]);
    expect(await control(productId, runId, 'retry')).toEqual({
      applied: false,
      reason: 'nothing_to_retry',
    });
  });
});

describe('o kill switch e o SLA', () => {
  it('INV-014 · no nível 3 (congelado) nada anda; abaixo disso a execução continua', async () => {
    const { runId } = await startRun(rig);
    await runAgent(rig, runId);
    await raiseKillswitch(rig.pool, { level: 2, reason: 'teste', actor: 'system' });
    expect(await rig.orchestrator.advance(runId)).toMatchObject({
      outcome: 'started',
      stepKey: 'competitors',
    });
    await runAgent(rig, runId);
    await raiseKillswitch(rig.pool, { level: 3, reason: 'teste', actor: 'system' });
    expect(await rig.orchestrator.advance(runId)).toEqual({ outcome: 'frozen' });
    expect((await stepsOf(rig, runId)).map((s) => s.key)).toEqual(['intel', 'competitors']);
  });

  it('execução desconhecida', async () => {
    expect(await rig.orchestrator.advance('0197a5c0-0000-7000-8000-0000000000dd')).toEqual({
      outcome: 'missing',
    });
  });

  it('passou do SLA: um único health.degraded, a execução continua', async () => {
    const { runId } = await startRun(rig);
    await rig.admin.query(
      `UPDATE workflow_runs SET sla_due_at = now() - interval '1 minute' WHERE id = $1`,
      [runId],
    );
    await rig.orchestrator.advance(runId);
    await rig.orchestrator.advance(runId);
    const degraded = await eventsOf(rig, 'health.degraded');
    expect(degraded).toHaveLength(1);
    expect(degraded[0]).toMatchObject({
      actor: 'system',
      payload: { component: 'workflow:PLB-SALES-001' },
    });
    expect(String(degraded[0]?.payload.detail)).toContain('SLA');
    expect((await runOf(rig, runId)).context.slaAlerted).toBe(true);
    expect((await runOf(rig, runId)).state).toBe('running');
  });

  it('o SLA mede o trabalho do sistema, não a espera do dono: execução esperando aprovação não alerta', async () => {
    const { runId } = await startRun(rig);
    await runUntil(rig, runId, 'publish');
    await rig.admin.query(
      `UPDATE workflow_runs SET sla_due_at = now() - interval '1 hour' WHERE id = $1`,
      [runId],
    );
    await rig.orchestrator.advance(runId);
    expect(await eventsOf(rig, 'health.degraded')).toHaveLength(0);
  });

  it('com o relógio injetado, antes do prazo não alerta', async () => {
    await rig.close();
    rig = await createRig({ clock: () => new Date('2000-01-01T00:00:00Z') });
    const { runId } = await startRun(rig);
    await rig.admin.query(
      `UPDATE workflow_runs SET sla_due_at = now() - interval '1 minute' WHERE id = $1`,
      [runId],
    );
    await rig.orchestrator.advance(runId);
    expect(await eventsOf(rig, 'health.degraded')).toHaveLength(0); // para este relógio, o prazo ainda não venceu
  });
});

describe('a varredura reencontra o que um evento perdido deixou parado', () => {
  it('tarefa terminada sem o aviso: a varredura fecha o passo e cria o seguinte', async () => {
    const { runId } = await startRun(rig);
    await runAgent(rig, runId); // o agente terminou; o evento nunca chegou ao orquestrador
    expect((await stepsOf(rig, runId)).length).toBe(1);
    expect(await rig.orchestrator.sweep()).toEqual({ advanced: 1, failed: 0 });
    expect((await stepsOf(rig, runId)).map((s) => s.key)).toEqual(['intel', 'competitors']);
    // Varrer de novo não cria nada.
    await rig.orchestrator.sweep();
    expect((await stepsOf(rig, runId)).length).toBe(2);
  });

  it('só varre o que está andando: bloqueadas, canceladas e concluídas ficam como estão', async () => {
    const blocked = await startRun(rig);
    await finishStep(rig, blocked.runId, { status: 'budget_exceeded' });
    expect(await rig.orchestrator.sweep()).toEqual({ advanced: 0, failed: 0 });
  });

  it('uma execução com defeito não impede a varredura das outras', async () => {
    const broken = await startRun(rig);
    const good = await startRun(rig);
    await runAgent(rig, good.runId);
    // O playbook da execução quebrada some do banco (corrompido): avançá-la falha, e a varredura segue.
    await rig.admin.query(`ALTER TABLE workflow_runs DISABLE TRIGGER workflow_runs_guard`);
    await rig.admin
      .query(`UPDATE workflow_runs SET playbook_hash = $2 WHERE id = $1`, [
        broken.runId,
        'b'.repeat(64),
      ])
      .catch(() => undefined);
    await rig.admin.query(`ALTER TABLE workflow_runs ENABLE TRIGGER workflow_runs_guard`);
    const result = await rig.orchestrator.sweep();
    expect(result.advanced + result.failed).toBe(2);
    expect((await stepsOf(rig, good.runId)).map((s) => s.key)).toEqual(['intel', 'competitors']);
  });
});

describe('mudar o playbook nunca altera uma execução em andamento (G-25)', () => {
  it('a execução segue com a versão (hash) com que nasceu, lida do banco, mesmo que o arquivo vigente seja outro', async () => {
    const { runId } = await startRun(rig); // nasce com a v1 (teto de US$ 3,50)
    // O arquivo "muda" para um teto de US$ 0,01 e o orquestrador sobe de novo com ele.
    const v2 = playbookVariant((t) => t.replace('max_cost_usd: 3.50', 'max_cost_usd: 0.01'));
    const restarted = new Orchestrator({
      pool: rig.pool,
      jobs: rig.queue,
      playbooks: v2,
      ...creativeKit(),
    });
    await restarted.register();
    // a v1 do fluxo da página, a v1 do fluxo de criativos e a v1 do de anúncios (o rig registra os três) e a v2 da página
    expect(await count('SELECT count(*) AS n FROM playbook_versions')).toBe(4);
    expect(
      await count(
        `SELECT count(*) AS n FROM playbook_versions WHERE playbook_id = 'PLB-SALES-001'`,
      ),
    ).toBe(2);

    await runAgent(rig, runId, { cost: 500_000 }); // com a v2 isto estouraria o teto; com a v1 (a da execução) não
    expect(await restarted.advance(runId)).toMatchObject({
      outcome: 'started',
      stepKey: 'competitors',
    });

    // Uma execução NOVA já nasce com a v2 e para no teto dela.
    const fresh = await seedProduct(rig, 'Novo');
    const started = await restarted.startFromEvent(await submit(rig, fresh));
    expect(started.started).toBe(true);
    const freshRun = (started as { runId: string }).runId;
    await runAgent(rig, freshRun, { cost: 20_000 });
    await restarted.advance(freshRun);
    expect(await runOf(rig, freshRun)).toMatchObject({
      state: 'blocked',
      block_reason: 'cost_cap',
    });
  });
});
