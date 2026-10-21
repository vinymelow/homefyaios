/**
 * O agendamento semanal da descoberta (M5a, T-522c3; G-158): o scheduler só ENFILEIRA, no dia da semana e na hora de parede do fuso
 * da loja (domingo 07:00 de Denver), uma vez por ocorrência, mesmo na volta do horário de verão. A função pura `dueOf` é testada
 * sozinha; o disparo, com Postgres e fila reais.
 */
import { installQueueSchema } from '@homefy/db';
import { createTestDatabase, type TestDatabase } from '@homefy/db/testing';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { DISCOVERY_QUEUES, DiscoveryJob } from '../../src/discovery/queues';
import { DailyScheduler, dueOf, weekdayIn, type DailySchedule } from '../../src/jobs/daily';
import { PgBossQueue } from '../../src/lib/queue';

const WEEKLY: DailySchedule = {
  name: 'discovery.weekly',
  at: '07:00',
  weekday: 0,
  timeZone: 'America/Denver',
  queue: DISCOVERY_QUEUES.batch,
  data: { trigger: 'weekly' },
};

describe('dueOf — a ocorrência semanal', () => {
  it('é o último domingo 07:00 de Denver (MDT, UTC−6), nunca outro dia', () => {
    // 2026-10-21 é quarta; o domingo anterior é 18/10.
    expect(dueOf(WEEKLY, new Date('2026-10-21T12:00:00Z')).toISOString()).toBe(
      '2026-10-18T13:00:00.000Z',
    );
    // No próprio domingo, antes das 07:00 locais, vale o domingo anterior; depois, o de hoje.
    expect(dueOf(WEEKLY, new Date('2026-10-25T12:59:00Z')).toISOString()).toBe(
      '2026-10-18T13:00:00.000Z',
    );
    expect(dueOf(WEEKLY, new Date('2026-10-25T13:00:00Z')).toISOString()).toBe(
      '2026-10-25T13:00:00.000Z',
    );
  });

  it('acompanha o horário de verão: domingo 07:00 em MST (UTC−7) depois da volta', () => {
    // O horário de verão acaba em 01/11/2026; 08/11 é domingo.
    expect(dueOf(WEEKLY, new Date('2026-11-10T00:00:00Z')).toISOString()).toBe(
      '2026-11-08T14:00:00.000Z',
    );
    expect(weekdayIn(new Date('2026-11-08T14:00:00Z'), 'America/Denver')).toBe(0);
  });

  it('sem `weekday` é diário, como sempre foi', () => {
    const daily = { ...WEEKLY };
    delete daily.weekday;
    expect(dueOf(daily, new Date('2026-10-21T14:00:00Z')).toISOString()).toBe(
      '2026-10-21T13:00:00.000Z',
    );
  });
});

describe('o disparo', () => {
  let db: TestDatabase;
  let queue: PgBossQueue;
  let now: Date;
  beforeEach(async () => {
    db = await createTestDatabase();
    await installQueueSchema(db.admin, {
      queues: [{ name: DISCOVERY_QUEUES.batch, policy: 'short', retryLimit: 0 }],
    });
    queue = new PgBossQueue({ pool: db.pool('scheduler_rw') });
    await queue.start();
  });
  afterEach(async () => {
    await queue.stop();
    await db.close();
  });
  const scheduler = (): DailyScheduler =>
    new DailyScheduler({
      pool: db.pool('scheduler_rw'),
      jobs: queue,
      schedules: [WEEKLY],
      clock: () => now,
    });
  const queued = async (): Promise<unknown[]> =>
    (
      await db.admin.query(`SELECT data FROM pgboss.job WHERE name = $1`, [DISCOVERY_QUEUES.batch])
    ).rows.map((r) => r.data);

  it('dispara uma vez por domingo, com o `dueAt` da ocorrência no contrato do job', async () => {
    now = new Date('2026-10-21T12:00:00Z'); // quarta: só registra a ocorrência atual
    const s = scheduler();
    expect(await s.tick()).toEqual([]);
    now = new Date('2026-10-25T12:00:00Z'); // domingo 06:00 local: ainda não
    expect(await s.tick()).toEqual([]);
    now = new Date('2026-10-25T13:05:00Z'); // domingo 07:05 local
    expect(await s.tick()).toEqual(['discovery.weekly']);
    expect(await s.tick()).toEqual([]); // a mesma ocorrência não dispara de novo
    const [job] = await queued();
    expect(DiscoveryJob.parse(job)).toEqual({
      trigger: 'weekly',
      dueAt: '2026-10-25T13:00:00.000Z',
    });
    expect(await queued()).toHaveLength(1);
  });
});
