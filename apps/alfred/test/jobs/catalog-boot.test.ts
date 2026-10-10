/**
 * A carga inicial do catálogo no boot do scheduler: acontece uma vez, não duas, e reiniciar o processo não a repete.
 * Sem workers rodando, para o teste enxergar a fila parada (Postgres e pg-boss reais).
 */
import { installQueueSchema } from '@homefy/db';
import { createTestDatabase, type TestDatabase } from '@homefy/db/testing';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { ensureInitialSync } from '../../src/jobs/catalog/boot';
import { CATALOG_QUEUES } from '../../src/jobs/catalog/queues';
import { PgBossQueue } from '../../src/lib/queue';
import { allQueueSpecs } from '../../src/queues';
import { captureLogger } from '../helpers';

let db: TestDatabase;
let queue: PgBossQueue;

beforeEach(async () => {
  db = await createTestDatabase();
  await installQueueSchema(db.admin, { queues: allQueueSpecs() });
  queue = new PgBossQueue({ pool: db.pool('scheduler_rw') });
  await queue.start();
});
afterEach(async () => {
  await queue.stop();
  await db.close();
});

const pending = async (): Promise<Record<string, unknown>[]> =>
  (
    await db.admin.query<{ data: Record<string, unknown> }>(
      `SELECT data FROM pgboss.job WHERE name = $1 AND state IN ('created', 'retry', 'active')`,
      [CATALOG_QUEUES.sync],
    )
  ).rows.map((r) => r.data);

const addSync = (status: 'running' | 'succeeded' | 'failed') =>
  db.admin.query(
    `INSERT INTO catalog_syncs (id, kind, status, correlation_id)
     VALUES (gen_random_uuid(), 'full', $1, gen_random_uuid())`,
    [status],
  );

describe('ensureInitialSync', () => {
  it('espelho nunca sincronizado: enfileira UMA sincronização completa; pedir de novo não enfileira outra', async () => {
    const log = captureLogger();
    expect(await ensureInitialSync(db.pool('scheduler_rw'), queue, log)).toBe(true);
    expect(await pending()).toEqual([{ kind: 'full', trigger: 'boot' }]);
    expect(log.entries.some((e) => e.msg?.includes('carga inicial enfileirada'))).toBe(true);

    // Dois boots seguidos, ou duas instâncias: a fila (política "short") recusa o segundo pedido.
    expect(await ensureInitialSync(db.pool('scheduler_rw'), queue, log)).toBe(false);
    expect(await pending()).toHaveLength(1);
  });

  it('já houve uma sincronização que deu certo: reiniciar o processo não recarrega o catálogo', async () => {
    await addSync('succeeded');
    expect(await ensureInitialSync(db.pool('scheduler_rw'), queue)).toBe(false);
    expect(await pending()).toEqual([]);
  });

  it('uma em andamento (ou que o processo deixou aberta) também conta: o job dela já existe', async () => {
    await addSync('running');
    expect(await ensureInitialSync(db.pool('scheduler_rw'), queue)).toBe(false);
  });

  it('só houve falhas: tenta a carga inicial de novo', async () => {
    await addSync('failed');
    expect(await ensureInitialSync(db.pool('scheduler_rw'), queue)).toBe(true);
    expect(await pending()).toHaveLength(1);
  });
});
