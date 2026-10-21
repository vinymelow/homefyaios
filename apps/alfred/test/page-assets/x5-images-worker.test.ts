/**
 * Como a imagem anda sozinha (T-535; ADR-046 ponto 3), com a fila de verdade (pg-boss) e o Postgres de verdade: a proposta `image.generate` liberada
 * entra na MESMA fila do vídeo (`executor.x5`), uma passada só (a imagem é síncrona), e a varredura reenfileira o que o aviso do Ledger não entregou.
 */
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { EXECUTOR_QUEUES } from '../../src/executors/queues';
import { registerExecutorWorker } from '../../src/executors/worker';
import type { X1Executor } from '../../src/executors/x1';
import type { X5Executor } from '../../src/executors/x5';
import { enqueueX5, registerX5Worker, X5Sweeper } from '../../src/executors/x5-worker';
import { PgBossQueue } from '../../src/lib/queue';
import { waitFor } from '../helpers';
import { createAssetBench, GENEROUS_SITE, type AssetBench } from './bench';

let t: AssetBench;
let queue: PgBossQueue;
/** O X5 de vídeo não participa destes testes: só existe para preencher a opção do worker. */
const noVideo = {
  pending: async () => [],
  run: async () => ({ kind: 'ignored', reason: 'not_x5' }),
} as unknown as X5Executor;

beforeEach(async () => {
  t = await createAssetBench({ queues: true });
  await t.setLimits(GENEROUS_SITE);
  queue = new PgBossQueue({ pool: t.db.pool('executor_rw') });
  await queue.start();
});
afterEach(async () => {
  await queue.stop();
  await t.close();
});

const generated = (assetId: string) => async () => (await t.asset(assetId)).status === 'generated';

describe('o worker do X5 com imagens', () => {
  it('a proposta de imagem liberada vai pela fila `executor.x5` e vira um ativo gerado, em uma passada', async () => {
    await registerX5Worker({
      jobs: queue,
      db: t.db.pool('executor_rw'),
      executor: noVideo,
      images: t.x5,
      logger: t.log,
      pollingIntervalSeconds: 0.5,
    });
    const s = await t.allowed();
    expect(await enqueueX5(queue, { proposalId: s.proposalId, trigger: 'event' })).not.toBeNull();
    await waitFor('a imagem ser gerada e guardada', generated(s.assetId), {
      timeoutMs: 40_000,
      everyMs: 200,
    });
    expect(await t.proposalStatus(s.proposalId)).toBe('executed');
    expect(t.provider.calls).toHaveLength(1);
    expect(await t.costs(s.assetId)).toHaveLength(1);
    expect(t.media.keys()).toHaveLength(1);
  });

  it('o worker do X1 passa a proposta de imagem liberada ao X5, em vez de executá-la', async () => {
    const x1 = {
      run: () => Promise.reject(new Error('o X1 não pode tocar em imagem')),
    } as unknown as X1Executor;
    await registerExecutorWorker({
      jobs: queue,
      db: t.db.pool('executor_rw'),
      executor: x1,
      videoEnabled: true,
      logger: t.log,
      pollingIntervalSeconds: 0.5,
    });
    await registerX5Worker({
      jobs: queue,
      db: t.db.pool('executor_rw'),
      executor: noVideo,
      images: t.x5,
      logger: t.log,
      pollingIntervalSeconds: 0.5,
    });
    const s = await t.allowed();
    await queue.send(EXECUTOR_QUEUES.run, { proposalId: s.proposalId, trigger: 'sweep' });
    await waitFor('a imagem ser gerada', generated(s.assetId), { timeoutMs: 40_000, everyMs: 200 });
    expect(await t.proposalStatus(s.proposalId)).toBe('executed');
    expect(t.provider.calls).toHaveLength(1);
  });

  it('a varredura acha a proposta liberada que o aviso não entregou e a enfileira; o worker a gera', async () => {
    const s = await t.allowed();
    const sweeper = new X5Sweeper({ executor: noVideo, images: t.x5, jobs: queue, logger: t.log });
    expect(await sweeper.runOnce()).toBe(1);
    await registerX5Worker({
      jobs: queue,
      db: t.db.pool('executor_rw'),
      executor: noVideo,
      images: t.x5,
      logger: t.log,
      pollingIntervalSeconds: 0.5,
    });
    await waitFor('a imagem ser gerada pela varredura', generated(s.assetId), {
      timeoutMs: 40_000,
      everyMs: 200,
    });
    expect(t.provider.calls).toHaveLength(1);
    // Nada sobra para a próxima varredura.
    expect(await sweeper.runOnce()).toBe(0);
    expect(EXECUTOR_QUEUES.x5).toBeTruthy();
  });
});
