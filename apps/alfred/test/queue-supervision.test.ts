/**
 * A supervisão do pg-boss (expirar, arquivar, limpar) roda no alfred-scheduler com o papel `scheduler_rw`, que NÃO é
 * dono do esquema `pgboss`. Este teste liga a supervisão de verdade, com intervalos curtos, e exige que nenhum
 * erro de privilégio apareça; sem isso, a fila de produção pararia de se limpar em silêncio.
 */
import { createTestDatabase, type TestDatabase } from '@homefy/db/testing';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { PgBossQueue } from '../src/lib/queue';
import { captureLogger, createSinkQueues, SINK_A, sleep } from './helpers';
import { createPool } from '@homefy/db';

describe('supervisão da fila como scheduler_rw', () => {
  let db: TestDatabase;
  beforeAll(async () => {
    db = await createTestDatabase();
    await createSinkQueues(db);
  });
  afterAll(async () => {
    await db.close();
  });

  it('roda vários ciclos sem erro de privilégio e sem derrubar o processo', async () => {
    const pool = createPool(db.url('scheduler_rw'), { max: 6 });
    const logger = captureLogger();
    const queue = new PgBossQueue({ pool, supervise: true, logger, superviseIntervalSeconds: 1 });
    await queue.start();
    try {
      await queue.send(SINK_A, { n: 1 });
      await queue.work<{ n: number }>(SINK_A, async () => undefined, {
        pollingIntervalSeconds: 0.5,
      });
      await sleep(4_500); // vários ciclos de supervisão e manutenção

      const errors = logger.entries.filter((e) => e.level === 'error');
      expect(errors.map((e) => String((e.obj as { err?: Error }).err?.message))).toEqual([]);
      const state = await db.admin.query<{ state: string }>(
        'SELECT state FROM pgboss.job WHERE name = $1',
        [SINK_A],
      );
      expect(state.rows.map((r) => r.state)).toEqual(['completed']);
    } finally {
      await queue.stop();
      await pool.end();
    }
  }, 30_000);
});
