/**
 * O agendador diário (T-104): a ocorrência das 03:00 de Denver é reivindicada pela chave primária de `scheduled_runs`,
 * na MESMA transação que enfileira o job. Postgres e fila (pg-boss) reais.
 *
 *   INV-010  o horário é do relógio de parede do fuso, inclusive na volta do horário de verão;
 *   INV-022  com duas instâncias, a ocorrência acontece UMA vez (mesma técnica do despachante do Ledger);
 *   INV-011  se o enfileiramento falha, a reivindicação desfaz junto: o padrão seguro é tentar de novo, nunca "perder".
 */
import { installQueueSchema } from '@homefy/db';
import { createPool } from '@homefy/db';
import { createTestDatabase, type TestDatabase } from '@homefy/db/testing';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { DailyScheduler, type DailySchedule } from '../../src/jobs/daily';
import { PgBossQueue, type JobQueue } from '../../src/lib/queue';
import { captureLogger, decorate, waitFor } from '../helpers';

const QUEUE = 'test.daily';
const RECONCILE: DailySchedule = {
  name: 'catalog.reconcile',
  at: '03:00',
  timeZone: 'America/Denver',
  queue: QUEUE,
  data: { kind: 'reconcile', trigger: 'schedule' },
};

let db: TestDatabase;
let queue: PgBossQueue;
let clockNow: Date;
const clock = (): Date => clockNow;
const at = (iso: string): void => {
  clockNow = new Date(iso);
};

beforeEach(async () => {
  db = await createTestDatabase();
  await installQueueSchema(db.admin, { queues: [QUEUE] });
  queue = new PgBossQueue({ pool: db.pool('scheduler_rw') });
  await queue.start();
  at('2026-10-10T12:00:00Z'); // 06:00 em Denver (MDT): depois das 03:00 de hoje
});
afterEach(async () => {
  await queue.stop();
  await db.close();
});

const scheduler = (over: Partial<ConstructorParameters<typeof DailyScheduler>[0]> = {}) =>
  new DailyScheduler({
    pool: db.pool('scheduler_rw'),
    jobs: queue,
    schedules: [RECONCILE],
    clock,
    logger: captureLogger(),
    ...over,
  });

const jobs = async () =>
  (
    await db.admin.query<{ data: Record<string, unknown> }>(
      'SELECT data FROM pgboss.job WHERE name = $1 ORDER BY created_on',
      [QUEUE],
    )
  ).rows.map((r) => r.data);
const claims = async (name = RECONCILE.name) =>
  (
    await db.admin.query<{ due_at: Date }>(
      'SELECT due_at FROM scheduled_runs WHERE name = $1 ORDER BY due_at',
      [name],
    )
  ).rows.map((r) => r.due_at.toISOString());

describe('a primeira vez que o agendamento existe', () => {
  it('só anota a ocorrência atual: não há nada "perdido" para recuperar (a carga inicial é do boot)', async () => {
    const daily = scheduler();
    expect(await daily.tick()).toEqual([]);
    expect(await claims()).toEqual(['2026-10-10T09:00:00.000Z']);
    expect(await jobs()).toEqual([]);

    expect(await daily.tick()).toEqual([]); // o mesmo instante: nada de novo
    expect(await claims()).toHaveLength(1);
  });
});

describe('a ocorrência vence', () => {
  it('dispara UMA vez quando chega a hora, no horário de parede de Denver', async () => {
    const daily = scheduler();
    await daily.tick(); // anota 10/10 09:00Z

    at('2026-10-11T08:59:59Z'); // 02:59:59 em Denver: ainda não
    expect(await daily.tick()).toEqual([]);
    expect(await jobs()).toEqual([]);

    at('2026-10-11T09:00:00Z'); // 03:00:00 em Denver
    expect(await daily.tick()).toEqual(['catalog.reconcile']);
    expect(await jobs()).toEqual([
      { kind: 'reconcile', trigger: 'schedule', dueAt: '2026-10-11T09:00:00.000Z' },
    ]);

    at('2026-10-11T09:00:30Z');
    expect(await daily.tick()).toEqual([]); // já foi levada
    expect(await jobs()).toHaveLength(1);
  });

  it('o processo ficou fora do ar: ao voltar, roda a ocorrência perdida UMA vez (não uma por dia)', async () => {
    const daily = scheduler();
    await daily.tick(); // anota 10/10

    at('2026-10-14T15:00:00Z'); // três noites perdidas
    expect(await daily.tick()).toEqual(['catalog.reconcile']);
    expect(await jobs()).toEqual([
      { kind: 'reconcile', trigger: 'schedule', dueAt: '2026-10-14T09:00:00.000Z' },
    ]);
    expect(await claims()).toEqual(['2026-10-10T09:00:00.000Z', '2026-10-14T09:00:00.000Z']);
  });

  it('na volta do horário de verão, 03:00 deixa de ser 09:00Z e passa a ser 10:00Z', async () => {
    at('2026-10-31T12:00:00Z');
    const daily = scheduler();
    await daily.tick(); // anota 31/10 09:00Z (MDT)

    at('2026-11-01T09:30:00Z'); // em Denver já voltou a MST: são 02:30, ainda antes das 03:00
    expect(await daily.tick()).toEqual([]);
    at('2026-11-01T10:00:00Z'); // 03:00 MST
    expect(await daily.tick()).toEqual(['catalog.reconcile']);
    expect((await jobs()).at(-1)).toMatchObject({ dueAt: '2026-11-01T10:00:00.000Z' });
  });

  it('agendamentos diferentes são independentes (nome e hora próprios)', async () => {
    const other: DailySchedule = {
      name: 'briefing.morning',
      at: '08:30',
      timeZone: 'Europe/Lisbon',
      queue: QUEUE,
      data: { kind: 'briefing' },
    };
    const daily = scheduler({ schedules: [RECONCILE, other] });
    await daily.tick();
    expect(await claims('catalog.reconcile')).toHaveLength(1);
    expect(await claims('briefing.morning')).toHaveLength(1);

    at('2026-10-11T07:30:00Z'); // 08:30 de Lisboa (WEST, +1); em Denver são 01:30: só o briefing vence
    expect(await daily.tick()).toEqual(['briefing.morning']);
    at('2026-10-11T09:00:00Z');
    expect(await daily.tick()).toEqual(['catalog.reconcile']);
  });
});

describe('duas instâncias do scheduler', () => {
  it('na mesma virada, a ocorrência acontece uma única vez (INV-022)', async () => {
    const poolB = createPool(db.url('scheduler_rw'), { max: 4 });
    const queueB = new PgBossQueue({ pool: poolB });
    await queueB.start();
    try {
      const a = scheduler();
      const b = scheduler({ pool: poolB, jobs: queueB });
      await a.tick();

      at('2026-10-11T09:00:00Z');
      const fired = (await Promise.all([a.tick(), b.tick()])).flat();
      expect(fired).toEqual(['catalog.reconcile']);
      expect(await jobs()).toHaveLength(1);

      // E repetindo, com as duas, nada mais dispara.
      expect((await Promise.all([a.tick(), b.tick()])).flat()).toEqual([]);
      expect(await jobs()).toHaveLength(1);
    } finally {
      await queueB.stop();
      await poolB.end();
    }
  });
});

describe('verificações simultâneas na mesma instância', () => {
  it('se fundem numa só (a verificação demora, o relógio não espera)', async () => {
    const daily = scheduler();
    await daily.tick();
    at('2026-10-11T09:00:00Z');
    const [first, second] = await Promise.all([daily.tick(), daily.tick()]);
    expect(first).toBe(second); // o mesmo resultado, da mesma verificação
    expect(await jobs()).toHaveLength(1);
  });
});

describe('INV-011: o padrão seguro é tentar de novo', () => {
  it('se enfileirar falha, a reivindicação desfaz junto, e a próxima verificação dispara', async () => {
    const broken: JobQueue = decorate(() => ({
      send: () => Promise.reject(new Error('a fila está fora do ar')),
    }))(queue);
    const daily = scheduler();
    await daily.tick(); // anota 10/10

    at('2026-10-11T09:00:00Z');
    await expect(scheduler({ jobs: broken }).tick()).rejects.toThrow('a fila está fora do ar');
    expect(await claims()).toEqual(['2026-10-10T09:00:00.000Z']); // a de 11/10 NÃO ficou reivindicada
    expect(await jobs()).toEqual([]);

    expect(await daily.tick()).toEqual(['catalog.reconcile']); // a fila voltou: dispara
    expect(await jobs()).toHaveLength(1);
  });
});

describe('start e stop', () => {
  it('start verifica já (sem esperar o intervalo) e stop para o relógio', async () => {
    const daily = scheduler({ tickMs: 25 });
    daily.start();
    daily.start(); // idempotente
    await waitFor('a primeira verificação', async () => (await claims()).length === 1);

    at('2026-10-11T09:00:00Z');
    await waitFor('o disparo pelo intervalo', async () => (await jobs()).length === 1);
    await daily.stop();

    at('2026-10-12T09:00:00Z');
    await new Promise((r) => setTimeout(r, 120));
    expect(await jobs()).toHaveLength(1); // parado: nada mais dispara
  });
});
