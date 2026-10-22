/**
 * A fila `executor.run` e a vazão dos workers (G-100; visto no CI do Compose). Postgres e fila (pg-boss) reais.
 *
 *  - a varredura reenfileira a mesma proposta a cada poucos segundos: com a fila `short` ela NÃO empilha duplicatas enquanto um job da
 *    proposta espera, e o job de uma proposta nova não fica atrás de um monte delas;
 *  - um worker pega UM job por olhada: o intervalo da olhada é a vazão, e o padrão da Alfred é metade do do pg-boss.
 */
import { installQueueSchema } from '@homefy/db';
import { createTestDatabase, type TestDatabase } from '@homefy/db/testing';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { EXECUTOR_QUEUE_SPECS, EXECUTOR_QUEUES } from '../../src/executors/queues';
import { PgBossQueue } from '../../src/lib/queue';
import { allQueueSpecs } from '../../src/queues';
import { waitFor } from '../helpers';

let db: TestDatabase;
let queue: PgBossQueue;

beforeEach(async () => {
  db = await createTestDatabase();
  await installQueueSchema(db.admin, { queues: EXECUTOR_QUEUE_SPECS });
  queue = new PgBossQueue({ pool: db.pool('executor_rw'), pollingIntervalSeconds: 0.5 });
  await queue.start();
});
afterEach(async () => {
  await queue.stop();
  await db.close();
});

const waiting = async (key?: string): Promise<number> =>
  (
    await db.admin.query<{ n: number }>(
      `SELECT count(*)::int AS n FROM pgboss.job WHERE name = $1 AND state < 'active' AND ($2::text IS NULL OR singleton_key = $2)`,
      [EXECUTOR_QUEUES.run, key ?? null],
    )
  ).rows[0]?.n ?? 0;

describe('a fila executor.run é `short`', () => {
  it('a especificação que o migrador aplica diz `short`', () => {
    expect(allQueueSpecs().find((q) => q.name === EXECUTOR_QUEUES.run)?.policy).toBe('short');
  });

  it('a varredura reenfileirando a mesma proposta dez vezes deixa UM job esperando; outra proposta ganha o dela', async () => {
    const sent = [];
    for (let i = 0; i < 10; i += 1) {
      sent.push(
        await queue.send(
          EXECUTOR_QUEUES.run,
          { proposalId: 'p-1', trigger: 'sweep' },
          { singletonKey: 'p-1' },
        ),
      );
    }
    expect(sent.filter((id) => id !== null)).toHaveLength(1);
    expect(await waiting('p-1')).toBe(1);
    expect(
      await queue.send(
        EXECUTOR_QUEUES.run,
        { proposalId: 'p-2', trigger: 'sweep' },
        { singletonKey: 'p-2' },
      ),
    ).not.toBeNull();
    expect(await waiting()).toBe(2);
  });

  it('depois que o job da proposta é pego, uma nova varredura pode enfileirar outro (a proposta ainda não andou)', async () => {
    await queue.send(
      EXECUTOR_QUEUES.run,
      { proposalId: 'p-3', trigger: 'sweep' },
      { singletonKey: 'p-3' },
    );
    const taken: string[] = [];
    await queue.work<{ proposalId: string }>(
      EXECUTOR_QUEUES.run,
      async (job) => void taken.push(job.data.proposalId),
    );
    await waitFor('o job ser pego', async () => taken.length === 1);
    expect(
      await queue.send(
        EXECUTOR_QUEUES.run,
        { proposalId: 'p-3', trigger: 'sweep' },
        { singletonKey: 'p-3' },
      ),
    ).not.toBeNull();
  });
});

describe('a vazão do worker', () => {
  it('com o intervalo de 0,5 s o worker esvazia 8 jobs em poucos segundos (com 2 s levaria mais de 14)', async () => {
    for (let i = 0; i < 8; i += 1)
      await queue.send(
        EXECUTOR_QUEUES.run,
        { proposalId: `q-${i}`, trigger: 'sweep' },
        { singletonKey: `q-${i}` },
      );
    const seen: string[] = [];
    await queue.work<{ proposalId: string }>(
      EXECUTOR_QUEUES.run,
      async (job) => void seen.push(job.data.proposalId),
    );
    await waitFor('os 8 jobs', async () => seen.length === 8, { timeoutMs: 9_000 });
    expect(new Set(seen).size).toBe(8);
  }, 15_000);
});
