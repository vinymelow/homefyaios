/**
 * O orquestrador DENTRO do scheduler, sem chamar o motor à mão: o Ledger, o despachante, a fila, o worker (`defineWorker`) e a
 * varredura. O envio do dono e o fim da tarefa de um agente são eventos de verdade (emitidos pelos papéis `api_rw` e
 * `agents_rw`), e o orquestrador responde sozinho (INV-022: cada evento chega uma vez; INV-014: o worker respeita o kill switch).
 */
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { Dispatcher } from '../../src/ledger/dispatcher';
import { emit } from '../../src/ledger/emit';
import { SUBSCRIPTIONS } from '../../src/ledger/subscriptions';
import type { Orchestrator } from '../../src/orchestrator/engine';
import { Sweeper } from '../../src/orchestrator/sweeper';
import { registerOrchestratorWorkers } from '../../src/orchestrator/workers';
import { waitFor } from '../helpers';
import {
  agentJobs,
  createRig,
  lastStep,
  runAgent,
  runOf,
  seedProduct,
  stepsOf,
  INTAKE,
  type Rig,
} from './rig';

let rig: Rig;
let dispatcher: Dispatcher;
beforeEach(async () => {
  rig = await createRig();
  dispatcher = new Dispatcher({
    pool: rig.pool,
    listenUrl: rig.db.url('scheduler_rw'),
    queue: rig.queue,
    subscriptions: SUBSCRIPTIONS,
    sweepMs: 100,
  });
  await dispatcher.start();
  await registerOrchestratorWorkers({
    jobs: rig.queue,
    db: rig.pool,
    orchestrator: rig.orchestrator,
    logger: rig.log,
    pollingIntervalSeconds: 0.5,
  });
});
afterEach(async () => {
  await dispatcher.stop();
  await rig.close();
});

const runIdOf = async (productId: string): Promise<string | null> =>
  (
    await rig.admin.query<{ id: string }>(`SELECT id FROM workflow_runs WHERE subject_id = $1`, [
      productId,
    ])
  ).rows[0]?.id ?? null;

describe('Ledger → despachante → fila → worker → orquestrador', () => {
  it('o envio do dono inicia a execução e o fim da tarefa do agente anda para o passo seguinte, sem ninguém chamar o motor', async () => {
    const productId = await seedProduct(rig);
    await emit(rig.api, {
      type: 'product.submitted',
      subject: { type: 'product', id: productId },
      actor: 'operator',
      payload: INTAKE,
    });
    const runId = await waitFor('a execução nascer', () => runIdOf(productId));
    await waitFor('o job do A1', async () => (await agentJobs(rig)).length === 1);
    expect(await runOf(rig, runId)).toMatchObject({ state: 'running', current_step: 'intel' });

    // O agente (papel agents_rw) termina a tarefa e emite o evento que o runtime emitirá.
    const taskId = await runAgent(rig, runId);
    await emit(rig.agents, {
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
    await waitFor(
      'o passo competitors',
      async () => (await lastStep(rig, runId)).key === 'competitors',
    );
    expect((await stepsOf(rig, runId)).map((s) => s.status)).toEqual(['succeeded', 'queued']);
    expect(await agentJobs(rig)).toHaveLength(2);
  });

  it('o dono cancela pelo evento run.control_requested e o orquestrador responde', async () => {
    const productId = await seedProduct(rig);
    await emit(rig.api, {
      type: 'product.submitted',
      subject: { type: 'product', id: productId },
      actor: 'operator',
      payload: INTAKE,
    });
    const runId = await waitFor('a execução nascer', () => runIdOf(productId));
    await emit(rig.api, {
      type: 'run.control_requested',
      subject: { type: 'product', id: productId },
      actor: 'operator',
      payload: { runId, command: 'cancel', note: 'teste' },
    });
    await waitFor(
      'a execução ser cancelada',
      async () => (await runOf(rig, runId)).state === 'cancelled',
    );
  });
});

describe('a varredura (Sweeper)', () => {
  const stuck = async (): Promise<string> => {
    // Uma execução cuja tarefa terminou mas cujo aviso se perdeu: só a varredura a reencontra.
    await dispatcher.stop();
    const productId = await seedProduct(rig);
    const event = await emit(rig.api, {
      type: 'product.submitted',
      subject: { type: 'product', id: productId },
      actor: 'operator',
      payload: INTAKE,
    });
    expect(event.inserted).toBe(true);
    const { loadEvent } = await import('../../src/ledger/event-job');
    const started = await rig.orchestrator.startFromEvent(await loadEvent(rig.pool, event.id));
    const runId = (started as { runId: string }).runId;
    await runAgent(rig, runId);
    return runId;
  };

  it('por temporizador: reencontra a execução parada sozinha', async () => {
    const runId = await stuck();
    const sweeper = new Sweeper({
      orchestrator: rig.orchestrator,
      intervalMs: 50,
      logger: rig.log,
    });
    sweeper.start();
    sweeper.start(); // iniciar duas vezes não cria dois temporizadores
    try {
      await waitFor(
        'o passo research',
        async () => (await lastStep(rig, runId)).key === 'competitors',
      );
    } finally {
      await sweeper.stop();
    }
    const steps = (await stepsOf(rig, runId)).length;
    await new Promise((r) => setTimeout(r, 200)); // parado: não varre mais
    expect((await stepsOf(rig, runId)).length).toBe(steps);
  });

  it('runOnce funde chamadas simultâneas numa só varredura', async () => {
    await stuck();
    const sweeper = new Sweeper({ orchestrator: rig.orchestrator, logger: rig.log });
    const [a, b] = await Promise.all([sweeper.runOnce(), sweeper.runOnce()]);
    expect(a).toBe(b); // o mesmo resultado, da mesma varredura
    expect(a).toEqual({ advanced: 1, failed: 0 });
  });

  it('uma varredura que falha vai para o log e não derruba o processo', async () => {
    const broken = {
      sweep: () => Promise.reject(new Error('banco fora')),
    } as unknown as Orchestrator;
    const sweeper = new Sweeper({ orchestrator: broken, logger: rig.log });
    expect(await sweeper.runOnce()).toEqual({ advanced: 0, failed: 1 });
    expect(rig.log.entries.some((e) => e.level === 'error' && /varredura/.test(e.msg ?? ''))).toBe(
      true,
    );
  });
});
