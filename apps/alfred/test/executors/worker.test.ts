/**
 * Como uma proposta liberada chega ao executor (ADR-036, ponto 1), com a fila de verdade (pg-boss) e o Ledger:
 *  - o despachante entrega `approval.decided` e `policy.decided`; o worker relê a proposta e ignora o que não libera nada;
 *  - a varredura reenfileira o que o aviso não entregou (um aviso perdido nunca é uma publicação perdida);
 *  - com o kill switch no nível 3 o worker não executa (INV-014): o job fica adiado, não perdido.
 */
import { raiseKillswitch } from '@homefy/db';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { EXECUTOR_QUEUES } from '../../src/executors/queues';
import { ExecutorSweeper } from '../../src/executors/sweeper';
import { registerExecutorWorker } from '../../src/executors/worker';
import { sleep, waitFor } from '../helpers';
import { eventsOf } from '../orchestrator/rig';
import { createExecRig, type ExecRig } from './support';

let ctx: ExecRig;
beforeAll(async () => {
  ctx = await createExecRig();
  await registerExecutorWorker({
    jobs: ctx.rig.queue,
    db: ctx.pool,
    executor: ctx.executor,
    logger: ctx.log,
    pollingIntervalSeconds: 0.5,
  });
});
afterAll(async () => {
  await ctx.close();
});

/** O job que o despachante cria para o assinante `executor-run` de um evento. */
async function eventJob(
  type: 'approval.decided' | 'policy.decided',
  proposalId: string,
): Promise<string | null> {
  const found = (await eventsOf(ctx.rig, type)).filter((e) => e.payload.proposalId === proposalId);
  const event = found.at(-1);
  if (!event) throw new Error(`não há ${type} para a proposta`);
  return ctx.rig.queue.send(EXECUTOR_QUEUES.run, {
    eventId: event.id,
    seq: 0,
    type,
    subscriber: 'executor-run',
  });
}

const statusOf = async (proposalId: string): Promise<string> =>
  (await ctx.state(proposalId)).status;

describe('o worker do executor', () => {
  it('a aprovação do dono (`approval.decided`) acorda o executor, que publica a página', async () => {
    const x = await ctx.approved();
    await eventJob('approval.decided', x.proposalId);
    await waitFor(
      'a proposta ser executada',
      async () => (await statusOf(x.proposalId)) === 'executed',
      {
        timeoutMs: 20_000,
        everyMs: 100,
      },
    );
    expect((await ctx.state(x.proposalId)).action?.status).toBe('succeeded');
  });

  it('a decisão ALLOW da política (`policy.decided`) acorda o executor, sem o dono', async () => {
    const x = await ctx.allowed();
    try {
      await eventJob('policy.decided', x.proposalId);
      await waitFor(
        'a proposta ser executada',
        async () => (await statusOf(x.proposalId)) === 'executed',
        {
          timeoutMs: 20_000,
          everyMs: 100,
        },
      );
    } finally {
      await ctx.clean();
    }
  });

  it('o que não libera nada é ignorado: uma rejeição do dono não cria ação', async () => {
    const x = await ctx.propose();
    const evaluated = await ctx.engine.evaluateProposal(x.proposalId);
    if (!evaluated.evaluated || evaluated.shortCode === null) throw new Error('cartão esperado');
    await ctx.engine.decide({
      shortCode: evaluated.shortCode,
      decision: 'reject',
      note: '',
      via: 'jarvis',
      strong: false,
    });
    const jobId = await eventJob('approval.decided', x.proposalId);
    await waitFor(
      'o job ser tratado',
      async () => {
        const { rows } = await ctx.rig.admin.query<{ state: string }>(
          'SELECT state FROM pgboss.job WHERE id = $1',
          [jobId],
        );
        return rows[0]?.state === 'completed';
      },
      { timeoutMs: 20_000, everyMs: 100 },
    );
    expect(await statusOf(x.proposalId)).toBe('rejected');
    expect(
      await ctx.p.rows('SELECT id FROM actions WHERE proposal_id = $1', [x.proposalId]),
    ).toHaveLength(0);
  });

  it('com o kill switch no nível 3 nada executa: o job espera, não se perde', async () => {
    const x = await ctx.approved();
    await raiseKillswitch(ctx.pool, { level: 3, reason: 'teste do worker', actor: 'executor:X1' });
    try {
      const jobId = await eventJob('approval.decided', x.proposalId);
      await sleep(2_500); // mais que o intervalo de consulta: o worker já teria pego o job
      expect(await statusOf(x.proposalId)).toBe('approved');
      expect(
        await ctx.p.rows('SELECT id FROM actions WHERE proposal_id = $1', [x.proposalId]),
      ).toHaveLength(0);
      // O job original foi reenfileirado com atraso (não executado): há um novo, ainda não liberado para o worker.
      const { rows } = await ctx.rig.admin.query<{ state: string; id: string }>(
        `SELECT id, state FROM pgboss.job WHERE name = $1 AND data ->> 'eventId' IS NOT NULL AND state IN ('created', 'completed')`,
        [EXECUTOR_QUEUES.run],
      );
      expect(rows.some((r) => r.state === 'created')).toBe(true);
      expect(jobId).toBeTruthy();
    } finally {
      await ctx.rig.admin.query(
        `SELECT * FROM lower_killswitch(0::smallint, 'fim do teste', 'operator', gen_random_uuid(), gen_random_uuid())`,
      );
      // O job adiado de verdade ficaria 15 s na fila; o teste o encerra e deixa a varredura provar a recuperação abaixo.
      await ctx.rig.admin.query(`DELETE FROM pgboss.job WHERE name = $1 AND state = 'created'`, [
        EXECUTOR_QUEUES.run,
      ]);
    }
    // A varredura acha a proposta liberada que ficou sem ação e a enfileira: é o que impede um aviso perdido de virar publicação perdida.
    const sweeper = new ExecutorSweeper({
      executor: ctx.executor,
      jobs: ctx.rig.queue,
      logger: ctx.log,
    });
    expect(await sweeper.runOnce()).toBeGreaterThanOrEqual(1);
    await waitFor(
      'a varredura executar a proposta',
      async () => (await statusOf(x.proposalId)) === 'executed',
      {
        timeoutMs: 20_000,
        everyMs: 100,
      },
    );
  });
});

describe('a varredura', () => {
  it('reenfileira a proposta liberada sem ação (aviso perdido) e não repete o que já foi executado', async () => {
    const x = await ctx.approved(); // sem nenhum job do despachante: o aviso "se perdeu"
    const sweeper = new ExecutorSweeper({
      executor: ctx.executor,
      jobs: ctx.rig.queue,
      logger: ctx.log,
    });
    expect(await sweeper.runOnce()).toBe(1);
    await waitFor(
      'a proposta ser executada',
      async () => (await statusOf(x.proposalId)) === 'executed',
      {
        timeoutMs: 20_000,
        everyMs: 100,
      },
    );
    expect(await sweeper.runOnce()).toBe(0);
  });

  it('uma falha na varredura vai para o log e não derruba o processo; chamadas simultâneas viram uma', async () => {
    const failing = new ExecutorSweeper({
      executor: { pending: () => Promise.reject(new Error('o banco piscou')) } as never,
      jobs: ctx.rig.queue,
      logger: ctx.log,
    });
    const [a, b] = await Promise.all([failing.runOnce(), failing.runOnce()]);
    expect([a, b]).toEqual([0, 0]);
    expect(
      ctx.log.entries.some((e) => (e.msg ?? '').includes('a varredura do executor falhou')),
    ).toBe(true);
  });

  it('o temporizador varre sozinho e para limpo', async () => {
    const x = await ctx.approved();
    const sweeper = new ExecutorSweeper({
      executor: ctx.executor,
      jobs: ctx.rig.queue,
      intervalMs: 100,
      logger: ctx.log,
    });
    sweeper.start();
    sweeper.start(); // idempotente
    try {
      await waitFor(
        'o temporizador executar a proposta',
        async () => (await statusOf(x.proposalId)) === 'executed',
        {
          timeoutMs: 20_000,
          everyMs: 100,
        },
      );
    } finally {
      await sweeper.stop();
    }
  });
});
