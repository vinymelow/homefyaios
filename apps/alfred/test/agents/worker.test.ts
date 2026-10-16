/**
 * O worker da fila `agents.run` (INV-014): nasce de `defineWorker`, então com o kill switch no nível 3 nenhuma tarefa de agente
 * começa (o job é adiado, não perdido); job malformado é descartado com registro; e o trabalho de verdade, pela fila, termina
 * com os eventos que acordam o orquestrador. Fila e Postgres reais; o modelo é o dos roteiros.
 */
import { raiseKillswitch } from '@homefy/db';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { ORCHESTRATOR_QUEUES } from '../../src/orchestrator/queues';
import { registerAgentWorker } from '../../src/agents/worker';
import { waitFor } from '../helpers';
import { createRig, type Rig } from '../orchestrator/rig';
import { captureLogger } from '../helpers';
import { pipelineFor } from './support';

let rig: Rig;
let p: ReturnType<typeof pipelineFor>;
const log = captureLogger();

beforeAll(async () => {
  rig = await createRig();
  p = pipelineFor(rig);
  await registerAgentWorker({
    jobs: rig.queue,
    db: rig.agents,
    runtime: p.runtime,
    logger: log,
    pollingIntervalSeconds: 0.5,
    deferSeconds: 1,
  });
});
afterAll(async () => {
  await rig.close();
});

const tasksOf = async (productId: string) =>
  (
    await rig.admin.query<{ status: string }>(
      'SELECT status FROM agent_tasks WHERE product_id = $1',
      [productId],
    )
  ).rows;

describe('o worker de agentes', () => {
  it('pega o job da fila, roda a tarefa e emite os eventos que acordam o orquestrador', async () => {
    const { productId, runId } = await p.submitRack();
    await waitFor(
      'a tarefa do A1 terminar',
      async () => (await tasksOf(productId))[0]?.status === 'succeeded',
      {
        timeoutMs: 20_000,
        everyMs: 100,
      },
    );
    const events = await rig.admin.query<{ type: string }>(
      `SELECT e.type FROM events e
        WHERE e.correlation_id = (SELECT correlation_id FROM workflow_runs WHERE id = $1)
          AND e.type LIKE 'agent.task.%' ORDER BY e.seq`,
      [runId],
    );
    expect(events.rows.map((e) => e.type)).toEqual(['agent.task.started', 'agent.task.finished']);
  });

  it('INV-014 · com o kill switch no nível 3 nada começa; baixando, o job adiado roda (não se perde)', async () => {
    await raiseKillswitch(rig.api, {
      level: 3,
      reason: 'teste do worker de agentes',
      actor: 'operator',
    });
    try {
      const { productId } = await p.submitRack();
      await new Promise((resolve) => setTimeout(resolve, 3_000)); // vários ciclos de polling e de adiamento
      expect(await tasksOf(productId)).toEqual([]);
      expect(log.entries.some((e) => e.msg?.includes('kill switch ativo'))).toBe(true);

      await rig.admin.query(
        `SELECT lower_killswitch(0::smallint, 'teste', 'operator', gen_random_uuid(), gen_random_uuid())`,
      );
      await waitFor(
        'o job adiado rodar depois que o kill switch baixou',
        async () => (await tasksOf(productId))[0]?.status === 'succeeded',
        {
          timeoutMs: 20_000,
          everyMs: 200,
        },
      );
    } finally {
      await rig.admin
        .query(
          `SELECT lower_killswitch(0::smallint, 'teste', 'operator', gen_random_uuid(), gen_random_uuid())`,
        )
        .catch(() => undefined);
    }
  });

  it('job malformado é descartado com registro (repetir só repetiria o erro) e não deixa tarefa', async () => {
    await rig.queue.send(ORCHESTRATOR_QUEUES.agents, { qualquer: 'coisa' });
    await waitFor(
      'o descarte ser registrado',
      async () => log.entries.some((e) => e.msg?.includes('malformado')),
      {
        timeoutMs: 15_000,
        everyMs: 100,
      },
    );
    const entry = log.entries.find((e) => e.msg?.includes('malformado'));
    expect(entry?.level).toBe('error');
    // o registro sai antes de o handler devolver: o pg-boss marca o job como concluído logo depois
    const stateOfJob = async (): Promise<string | undefined> =>
      (
        await rig.admin.query<{ state: string }>(
          `SELECT state FROM pgboss.job WHERE name = $1 AND data = '{"qualquer":"coisa"}'::jsonb`,
          [ORCHESTRATOR_QUEUES.agents],
        )
      ).rows[0]?.state;
    await waitFor(
      'o job malformado ser concluído',
      async () => (await stateOfJob()) === 'completed',
      {
        timeoutMs: 10_000,
        everyMs: 100,
      },
    );
    expect(await stateOfJob()).toBe('completed');
  });
});
