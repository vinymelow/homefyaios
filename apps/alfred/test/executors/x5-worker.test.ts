/**
 * Como o vídeo anda sozinho (T-506; ADR-041 ponto 4; G-100), com a fila de verdade (pg-boss) e o Postgres de verdade:
 *  - `executor.x5` é a fila do andamento: cada job é UMA passada do laço, que agenda a seguinte com atraso até o vídeo terminar;
 *  - a fila é `short`: no máximo um job esperando por vídeo, então nem o aviso do Ledger, nem a varredura, nem a consulta agendada
 *    empilham passadas repetidas;
 *  - a varredura reenfileira o que o aviso não entregou e RETOMA o vídeo parado (a cadeia de consultas morreu), com um teto de
 *    retomadas (`stuck`); ela nunca paga nada, só enfileira, e quem age é o worker, sob o kill switch (INV-014).
 */
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { EXECUTOR_QUEUES } from '../../src/executors/queues';
import { registerExecutorWorker } from '../../src/executors/worker';
import type { X1Executor } from '../../src/executors/x1';
import { enqueueX5, registerX5Worker, X5Sweeper } from '../../src/executors/x5-worker';
import { PgBossQueue } from '../../src/lib/queue';
import { waitFor } from '../helpers';
import {
  COST_MICROS,
  createX5Bench,
  FAST,
  providerError,
  wrapProvider,
  type X5Bench,
} from './x5-support';

let t: X5Bench;
let queue: PgBossQueue;

beforeEach(async () => {
  t = await createX5Bench({ queues: true });
  // Como no processo de verdade: o `pg-boss` do executor usa o pool do `executor_rw`.
  queue = new PgBossQueue({ pool: t.rig.executor() });
  await queue.start();
});
afterEach(async () => {
  await queue.stop();
  await t.close();
});

const generated = (creativeId: string) => async () =>
  (await t.creative(creativeId)).status === 'generated';

/** Faz o vídeo parecer parado há `seconds` (a varredura o acha): o gatilho do banco carimba `updated_at`, então sai do caminho. */
async function age(creativeId: string, seconds: number): Promise<void> {
  const admin = t.rig.db.admin;
  await admin.query('ALTER TABLE creatives DISABLE TRIGGER creatives_guard');
  try {
    await admin.query(
      `UPDATE creatives SET updated_at = now() - make_interval(secs => $2) WHERE id = $1`,
      [creativeId, seconds],
    );
  } finally {
    await admin.query('ALTER TABLE creatives ENABLE TRIGGER creatives_guard');
  }
}

describe('o worker do X5', () => {
  it('conduz o vídeo do pedido ao fim, uma passada por job, agendando a seguinte com atraso', async () => {
    await registerX5Worker({
      jobs: queue,
      db: t.rig.executor(),
      executor: t.x5,
      logger: t.log,
      pollingIntervalSeconds: 0.5,
    });
    const s = await t.allowed();
    expect(await enqueueX5(queue, { proposalId: s.proposalId, trigger: 'event' })).not.toBeNull();
    await waitFor('o vídeo ser gerado e guardado', generated(s.creativeId), {
      timeoutMs: 40_000,
      everyMs: 200,
    });
    expect(await t.proposalStatus(s.proposalId)).toBe('executed');
    expect(t.server.counts().accepted).toBe(1);
    expect(await t.costs(s.creativeId)).toHaveLength(1);
    expect(t.media.keys()).toHaveLength(1);
  });

  it('a fila é `short`: dois pedidos para o mesmo vídeo viram um só job esperando (G-100)', async () => {
    const s = await t.allowed();
    const first = await enqueueX5(queue, { proposalId: s.proposalId, trigger: 'event' });
    const second = await enqueueX5(queue, { proposalId: s.proposalId, trigger: 'resume' });
    expect(first).not.toBeNull();
    expect(second).toBeNull();
    // Outro vídeo tem a própria fila de espera.
    const other = await t.allowed();
    expect(
      await enqueueX5(queue, { proposalId: other.proposalId, trigger: 'event' }),
    ).not.toBeNull();
  });

  it('o worker do X1 passa a proposta de vídeo liberada ao X5, em vez de executá-la', async () => {
    const x1 = {
      run: () => Promise.reject(new Error('o X1 não pode tocar em vídeo')),
    } as unknown as X1Executor;
    await registerExecutorWorker({
      jobs: queue,
      db: t.rig.executor(),
      executor: x1,
      videoEnabled: true,
      logger: t.log,
      pollingIntervalSeconds: 0.5,
    });
    await registerX5Worker({
      jobs: queue,
      db: t.rig.executor(),
      executor: t.x5,
      logger: t.log,
      pollingIntervalSeconds: 0.5,
    });
    const s = await t.allowed();
    await queue.send(EXECUTOR_QUEUES.run, { proposalId: s.proposalId, trigger: 'sweep' });
    await waitFor('o vídeo ser gerado', generated(s.creativeId), {
      timeoutMs: 40_000,
      everyMs: 200,
    });
    expect(await t.proposalStatus(s.proposalId)).toBe('executed');
    expect(t.server.counts().accepted).toBe(1);
  });
});

describe('a varredura do X5', () => {
  it('reenfileira a proposta liberada que o aviso não entregou, e para quando o vídeo termina', async () => {
    await registerX5Worker({
      jobs: queue,
      db: t.rig.executor(),
      executor: t.x5,
      logger: t.log,
      pollingIntervalSeconds: 0.5,
    });
    const sweeper = new X5Sweeper({ executor: t.x5, jobs: queue, logger: t.log });
    expect(await sweeper.runOnce()).toBe(0); // nada liberado ainda

    const s = await t.allowed();
    expect(await sweeper.runOnce()).toBe(1);
    await waitFor('o vídeo ser gerado', generated(s.creativeId), {
      timeoutMs: 40_000,
      everyMs: 200,
    });
    expect(await sweeper.runOnce()).toBe(0);
    expect(t.server.counts().accepted).toBe(1);
    await sweeper.stop();
  });

  it('não enfileira a proposta vencida nem a de um vídeo que o motor cancelou', async () => {
    const expired = await t.allowed();
    const cancelled = await t.allowed();
    const admin = t.rig.db.admin;
    await admin.query('ALTER TABLE proposals DISABLE TRIGGER proposals_guard');
    await admin.query(
      `UPDATE proposals SET created_at = now() - interval '3 hours', expires_at = now() - interval '1 hour' WHERE id = $1`,
      [expired.proposalId],
    );
    await t.rig
      .scheduler()
      .query(
        `UPDATE creatives SET status = 'cancelled', failure_message = 'cancelado no teste' WHERE id = $1`,
        [cancelled.creativeId],
      );
    expect(await t.x5.pending(10)).toEqual([]);
    expect(await t.x5.run(expired.proposalId)).toEqual({ kind: 'ignored', reason: 'expired' });
    expect(t.server.counts().accepted).toBe(0);
  });

  it('acha o vídeo parado além de `staleSeconds` e o marca para RETOMADA; o vídeo que anda não é tocado', async () => {
    const s = await t.allowed();
    expect(await t.x5.run(s.proposalId)).toMatchObject({ kind: 'waiting' });
    expect(await t.x5.pending(10)).toEqual([]); // acabou de andar
    await age(s.creativeId, 600);
    expect(await t.x5.pending(10)).toEqual([{ proposalId: s.proposalId, kind: 'resume' }]);
  });
});

describe('a retomada do vídeo parado', () => {
  it('conta a retomada, avisa no log e continua de onde parou: sem novo envio e com o custo uma vez só', async () => {
    const s = await t.allowed();
    expect(await t.x5.run(s.proposalId)).toMatchObject({ kind: 'waiting' });
    await age(s.creativeId, 600);

    expect(await t.x5.run(s.proposalId, { trigger: 'resume' })).toMatchObject({ kind: 'waiting' });
    expect((await t.creative(s.creativeId)).resumes).toBe(1);
    expect(
      t.log.entries.some(
        (e) => e.level === 'warn' && e.msg === 'vídeo parado: retomando de onde ficou',
      ),
    ).toBe(true);
    expect(await t.finish(s.proposalId)).toMatchObject({ kind: 'succeeded' });
    expect(t.server.counts().accepted).toBe(1);
    expect(await t.costs(s.creativeId)).toHaveLength(1);
    expect((await t.action(s.proposalId))?.response).toMatchObject({ resumes: 1 });
  });

  it('um vídeo que trava sempre no mesmo ponto não é retomado para sempre: `stuck`, e o custo já contado vai na frase', async () => {
    const s = await t.allowed();
    // O provedor termina e cobra, mas o download nunca funciona: o vídeo para sempre depois do custo.
    const broken = wrapProvider(t.provider, {
      fetch: () => Promise.reject(providerError('network')),
    });
    const x5 = t.executor({ provider: broken, settings: { ...FAST, maxResumes: 1 } });
    expect(await x5.run(s.proposalId)).toMatchObject({ kind: 'waiting' });
    expect(await x5.run(s.proposalId)).toMatchObject({ kind: 'waiting' });
    await expect(x5.run(s.proposalId)).rejects.toThrow();
    expect(await t.costs(s.creativeId)).toHaveLength(1);

    await age(s.creativeId, 600);
    await expect(x5.run(s.proposalId, { trigger: 'resume' })).rejects.toThrow(); // 1ª retomada: ainda tenta
    await age(s.creativeId, 600);
    const outcome = await x5.run(s.proposalId, { trigger: 'resume' }); // 2ª: passou do teto
    const creative = await t.expectFailed(s, outcome, 'stuck');
    expect(creative.failure_message).toMatch(/travou 1 vezes no mesmo ponto/);
    expect(creative.failure_message).toMatch(/já foi contado/);
    expect(await t.costs(s.creativeId)).toHaveLength(1); // contado uma vez, e só
    expect(creative.cost).toBe(COST_MICROS);
  });

  it('a retomada de um vídeo parado ANTES do envio recomeça de `requested`, uma vez só', async () => {
    const s = await t.allowed();
    const flaky = t.executor({ loadFacts: () => Promise.reject(new Error('o banco piscou')) });
    await expect(flaky.run(s.proposalId)).rejects.toThrow('o banco piscou');
    await age(s.creativeId, 600);
    expect(await t.x5.pending(10)).toEqual([{ proposalId: s.proposalId, kind: 'resume' }]);
    expect(await t.x5.run(s.proposalId, { trigger: 'resume' })).toMatchObject({ kind: 'waiting' });
    expect(t.server.counts().accepted).toBe(1);
    expect(await t.finish(s.proposalId)).toMatchObject({ kind: 'succeeded' });
  });
});
