/**
 * O vigia dos workers (`PgBossQueue.watchWorkers`): um worker que para de buscar jobs, ou que fica preso no mesmo lote, não dá erro
 * nenhum, e a fila parece vazia. O vigia avisa com o que o pg-boss sabe dele (INV-011: ver o que parou é o primeiro passo de
 * recuperar). Postgres e fila (pg-boss) reais.
 *
 * Fundamento: o diagnóstico do CI na pilha Compose (jobs `executor.run` e `orchestrator.events` esperando sem nenhum ativo e sem erro).
 */
import { installQueueSchema } from '@homefy/db';
import { createTestDatabase, type TestDatabase } from '@homefy/db/testing';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { PgBossQueue } from '../src/lib/queue';
import { captureLogger, waitFor } from './helpers';

const QUEUE = 'test.watchdog';

let db: TestDatabase;
let queue: PgBossQueue;

beforeEach(async () => {
  db = await createTestDatabase();
  await installQueueSchema(db.admin, { queues: [QUEUE] });
  queue = new PgBossQueue({ pool: db.pool('scheduler_rw') });
  await queue.start();
});
afterEach(async () => {
  await queue.stop();
  await db.close();
});

describe('workerHealth', () => {
  it('mostra o worker, com a busca recente, e nenhum job na mão quando a fila está vazia', async () => {
    await queue.work(QUEUE, async () => undefined, { pollingIntervalSeconds: 0.5 });
    await waitFor('a primeira busca', async () =>
      queue.workerHealth().some((w) => w.lastFetchedAt !== null),
    );
    const [worker] = queue.workerHealth().filter((w) => w.queue === QUEUE);
    expect(worker).toMatchObject({ queue: QUEUE, state: 'active', holding: 0, lastError: null });
    expect(Date.now() - (worker?.lastFetchedAt?.getTime() ?? 0)).toBeLessThan(5_000);
  });
});

describe('watchWorkers', () => {
  it('não avisa quando o worker busca em dia', async () => {
    const log = captureLogger();
    await queue.work(QUEUE, async () => undefined, { pollingIntervalSeconds: 0.5 });
    queue.watchWorkers(log, 30);
    await new Promise((resolve) => setTimeout(resolve, 11_000));
    expect(log.entries.filter((r) => r.level === 'warn')).toEqual([]);
  }, 20_000);

  it('avisa quando o worker fica preso no mesmo lote além do limite', async () => {
    const log = captureLogger();
    let release: () => void = () => undefined;
    const stuck = new Promise<void>((resolve) => {
      release = resolve;
    });
    await queue.work(QUEUE, async () => stuck, { pollingIntervalSeconds: 0.5 });
    await queue.send(QUEUE, { n: 1 });
    await waitFor('o lote na mão do worker', async () =>
      queue.workerHealth().some((w) => w.holding > 0),
    );
    queue.watchWorkers(log, 1); // limite de 1 s só para o teste
    const warning = await waitFor(
      'o aviso do vigia',
      async () => log.entries.find((r) => r.msg === 'worker da fila parado: não busca job novo'),
      { timeoutMs: 25_000 },
    );
    expect(warning).toMatchObject({ level: 'warn', obj: { queue: QUEUE, holding: 1 } });
    release();
  }, 40_000);
});
