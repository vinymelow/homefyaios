/**
 * O motor de políticas DENTRO do alfred-api, sem chamar o motor à mão: o Ledger, o despachante (no scheduler), a fila, o worker
 * (`defineWorker`, no papel `api_rw`) e a varredura de prazos. O orquestrador cria a proposta; o motor decide sozinho
 * (INV-022: cada evento chega uma vez; INV-014: o worker respeita o kill switch; ADR-033: a API consome a fila `policy.evaluate`;
 * INV-011: passou do prazo, nada acontece).
 */
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { Dispatcher } from '../../src/ledger/dispatcher';
import { SUBSCRIPTIONS } from '../../src/ledger/subscriptions';
import { PgBossQueue } from '../../src/lib/queue';
import { ORCHESTRATOR_QUEUES } from '../../src/orchestrator/queues';
import { PolicyEngine } from '../../src/policy/engine';
import { loadPolicyConfig } from '../../src/policy/loader';
import { PolicySweeper } from '../../src/policy/sweeper';
import { registerPolicyWorker } from '../../src/policy/workers';
import { waitFor } from '../helpers';
import { NOW, pipelineFor } from '../agents/support';
import { createRig, eventsOf, type Rig } from '../orchestrator/rig';

let rig: Rig;
let p: ReturnType<typeof pipelineFor>;
let apiQueue: PgBossQueue;
let dispatcher: Dispatcher;
let engine: PolicyEngine;

const newDispatcher = (): Dispatcher =>
  new Dispatcher({
    pool: rig.pool,
    listenUrl: rig.db.url('scheduler_rw'),
    queue: rig.queue,
    subscriptions: SUBSCRIPTIONS,
    sweepMs: 100,
  });

beforeAll(async () => {
  rig = await createRig();
  p = pipelineFor(rig);
  engine = new PolicyEngine({
    pool: rig.api,
    config: loadPolicyConfig(),
    logger: rig.log,
    clock: () => NOW,
  });
  // A fila do ponto de vista da API: o papel `api_rw` tem acesso ao esquema do pg-boss (ADR-033).
  apiQueue = new PgBossQueue({ pool: rig.api, logger: rig.log });
  await apiQueue.start();
  await apiQueue.assertQueues([ORCHESTRATOR_QUEUES.policy]);
  dispatcher = newDispatcher();
  await dispatcher.start();
  await registerPolicyWorker({
    jobs: apiQueue,
    db: rig.api,
    engine,
    logger: rig.log,
    pollingIntervalSeconds: 0.5,
  });
});
afterAll(async () => {
  await dispatcher.stop();
  await apiQueue.stop();
  await rig.close();
});

const proposalOf = async (runId: string) =>
  (
    await p.rows<{ id: string; status: string }>(
      "SELECT id, status FROM proposals WHERE run_id = $1 AND action_type <> 'research.approve_competitors'",
      [runId],
    )
  )[0];

describe('Ledger → despachante → fila → worker → motor de políticas', () => {
  it('a proposta criada pelo orquestrador é avaliada sozinha: o cartão abre e o orquestrador é avisado', async () => {
    const { runId } = await p.submitRack();
    await p.drive(runId); // o orquestrador cria a proposta e emite proposal.created
    const created = await proposalOf(runId);
    expect(created?.status === 'pending_policy' || created?.status === 'awaiting_approval').toBe(
      true,
    );

    await waitFor(
      'a política decidir',
      async () => (await proposalOf(runId))?.status === 'awaiting_approval',
    );
    const proposalId = (await proposalOf(runId))?.id as string;
    const [decided] = await eventsOf(rig, 'policy.decided', proposalId);
    expect(decided?.payload).toMatchObject({ decision: 'REQUIRE_APPROVAL' });
    expect(await eventsOf(rig, 'approval.requested')).not.toHaveLength(0);
    // `policy.decided` chega ao orquestrador pela fila dele (o despachante é o mesmo).
    await waitFor('o evento chegar à fila do orquestrador', async () => {
      const { rows } = await rig.admin.query(
        `SELECT 1 FROM pgboss.job WHERE name = $1 AND data ->> 'eventId' = $2`,
        [ORCHESTRATOR_QUEUES.events, decided?.id],
      );
      return rows.length === 1;
    });
  });

  it('com o kill switch no nível 3 o worker não avalia (o job fica adiado, não perdido)', async () => {
    // Com o nível 3 o orquestrador também não anda; então a proposta nasce antes, com o despachante parado, e o nível sobe
    // ANTES de o evento ser despachado ao worker.
    await dispatcher.stop();
    const { runId } = await p.submitRack();
    await p.drive(runId);
    await rig.admin.query(`UPDATE killswitch SET level = 3 WHERE id = 1`);
    try {
      dispatcher = newDispatcher();
      await dispatcher.start();
      await new Promise((resolve) => setTimeout(resolve, 2_500));
      expect((await proposalOf(runId))?.status).toBe('pending_policy');
    } finally {
      await rig.admin.query(`UPDATE killswitch SET level = 0 WHERE id = 1`);
    }
  });
});

describe('a varredura de prazos (PolicySweeper)', () => {
  it('vence sozinha o que passou do prazo e é inofensiva se rodar duas vezes ao mesmo tempo', async () => {
    const { runId } = await p.submitRack();
    await p.drive(runId);
    await waitFor(
      'a política decidir',
      async () => (await proposalOf(runId))?.status === 'awaiting_approval',
    );
    const proposalId = (await proposalOf(runId))?.id as string;
    await rig.admin.query('ALTER TABLE proposals DISABLE TRIGGER proposals_guard');
    await rig.admin.query(
      `UPDATE proposals SET created_at = now() - interval '10 days', expires_at = now() - interval '1 second' WHERE id = $1`,
      [proposalId],
    );
    await rig.admin.query('ALTER TABLE proposals ENABLE TRIGGER proposals_guard');

    const sweeper = new PolicySweeper({ engine, intervalMs: 50, logger: rig.log });
    const [a, b] = await Promise.all([sweeper.runOnce(), sweeper.runOnce()]);
    expect(a).toBe(b); // chamadas simultâneas se fundem numa só
    expect(a).toBe(1);
    expect((await proposalOf(runId))?.status).toBe('expired');
    await sweeper.stop();
  });

  it('uma falha na varredura vai para o log e não derruba o processo', async () => {
    const broken = new PolicyEngine({
      pool: rig.api,
      config: loadPolicyConfig(),
      logger: rig.log,
    });
    broken.expireDue = () => Promise.reject(new Error('banco fora'));
    const sweeper = new PolicySweeper({ engine: broken, logger: rig.log });
    expect(await sweeper.runOnce()).toBe(0);
    expect(
      rig.log.entries.some((e) => e.level === 'error' && /varredura de prazos/.test(e.msg ?? '')),
    ).toBe(true);
  });

  it('start() agenda a varredura e stop() a encerra', async () => {
    let calls = 0;
    const counting = new PolicyEngine({ pool: rig.api, config: loadPolicyConfig() });
    counting.expireDue = () => {
      calls += 1;
      return Promise.resolve(0);
    };
    const sweeper = new PolicySweeper({ engine: counting, intervalMs: 20 });
    sweeper.start();
    sweeper.start(); // idempotente
    await waitFor('a varredura rodar', async () => calls >= 2);
    await sweeper.stop();
    const after = calls;
    await new Promise((resolve) => setTimeout(resolve, 80));
    expect(calls).toBe(after);
  });
});
