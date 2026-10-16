/**
 * INV-014 — O kill switch nível 3 congela todo processamento. Todo worker é registrado por `defineWorker()`, que lê o
 * nível antes de cada tarefa. Fila e Postgres reais, conectados como `scheduler_rw`.
 */
import { createPool, raiseKillswitch } from '@homefy/db';
import { createTestDatabase, type TestDatabase } from '@homefy/db/testing';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { defineWorker, FREEZE_EXEMPT_WORKERS } from '../src/lib/worker';
import {
  captureLogger,
  createSinkQueues,
  sleep,
  SINK_A,
  startInstance,
  waitFor,
  type Instance,
} from './helpers';
import { makeSubscriptions } from '../src/ledger/subscriptions';

let db: TestDatabase;
let inst: Instance;
const ran: unknown[] = [];

beforeEach(async () => {
  ran.length = 0;
  db = await createTestDatabase();
  await createSinkQueues(db);
  inst = await startInstance(db, 'worker-guard', makeSubscriptions({}));
});
afterEach(async () => {
  await inst.close();
  await db.close();
});

const setLevel = (level: number) =>
  raiseKillswitch(db.pool('api_rw'), {
    level,
    reason: 'teste do guarda de workers',
    actor: 'operator',
  });
const lower = (level: number) =>
  db.admin.query(
    `SELECT lower_killswitch($1::smallint, 'teste', 'operator', gen_random_uuid(), gen_random_uuid())`,
    [level],
  );
const jobsIn = (state: string) =>
  db.admin
    .query<{ n: number }>(
      `SELECT count(*)::int AS n FROM pgboss.job WHERE name = $1 AND state = $2`,
      [SINK_A, state],
    )
    .then((r) => r.rows[0]?.n ?? 0);

const register = (extra: Partial<Parameters<typeof defineWorker>[0]> = {}) =>
  defineWorker({
    name: 'teste',
    queue: SINK_A,
    jobs: inst.queue,
    db: inst.pool,
    pollingIntervalSeconds: 0.5,
    deferSeconds: 1,
    handler: async (job) => {
      ran.push(job.data);
    },
    ...extra,
  });

describe('nível 0, 1 e 2: o worker trabalha', () => {
  it.each([0, 1, 2])('nível %i: a tarefa roda', async (level) => {
    if (level > 0) await setLevel(level);
    await register();
    await inst.queue.send(SINK_A, { n: level });
    await waitFor('a tarefa rodar', async () => ran.length === 1);
    expect(ran).toEqual([{ n: level }]);
  });
});

describe('nível 3: congela', () => {
  it('a tarefa NÃO roda enquanto o nível for 3, e o job não se perde: é adiado', async () => {
    await setLevel(3);
    const logger = captureLogger();
    await register({ logger });

    await inst.queue.send(SINK_A, { n: 1 });
    await waitFor('o aviso de adiamento', async () =>
      logger.entries.some((e) => e.level === 'warn'),
    );
    await sleep(1_500); // várias idas e vindas: nenhuma execução

    expect(ran).toEqual([]);
    expect(await jobsIn('created')).toBeGreaterThanOrEqual(1); // continua na fila, para depois
    const warning = logger.entries.find((e) => e.level === 'warn');
    expect(warning?.msg).toContain('kill switch ativo');
    expect(warning?.obj).toMatchObject({ worker: 'teste', level: 3 });
  });

  it('voltando ao normal, a tarefa adiada roda — uma vez só', async () => {
    await setLevel(3);
    await register();
    await inst.queue.send(SINK_A, { n: 7 });
    await sleep(1_300); // adiou pelo menos uma vez
    expect(ran).toEqual([]);

    await lower(0);

    await waitFor('a tarefa adiada rodar', async () => ran.length >= 1, { timeoutMs: 10_000 });
    await sleep(1_500);
    expect(ran).toEqual([{ n: 7 }]);
  });

  it('o congelamento vale para TODAS as tarefas enfileiradas, não só a primeira', async () => {
    await setLevel(3);
    await register({ concurrency: 5 });
    for (let n = 0; n < 5; n += 1) await inst.queue.send(SINK_A, { n });
    await sleep(2_000);
    expect(ran).toEqual([]);
  });

  it('freezeAtLevel mais baixo congela mais cedo (ex.: executor de anúncios no nível 2)', async () => {
    await setLevel(2);
    await register({ freezeAtLevel: 2 });
    await inst.queue.send(SINK_A, { n: 1 });
    await sleep(1_500);
    expect(ran).toEqual([]);
  });
});

describe('padrão seguro: parar', () => {
  it('se não consegue ler o kill switch, a tarefa não roda', async () => {
    const brokenPool = createPool(db.url('scheduler_rw'), { max: 1 });
    await brokenPool.end(); // pool encerrado: a leitura do nível falha

    await register({ db: brokenPool });
    await inst.queue.send(SINK_A, { n: 1 });
    await sleep(2_000);

    expect(ran).toEqual([]);
  });
});

describe('G-82: a exceção fechada dos workers que falam com o dono', () => {
  it('a lista é exatamente esta (crescer exige decisão escrita, ADR-039 ponto 8)', () => {
    expect([...FREEZE_EXEMPT_WORKERS]).toEqual([
      'channels-inbound',
      'channels-outbound',
      'channels-briefing',
      'executor-x3',
    ]);
  });

  it('um worker fora da lista não pode pedir freezeAtLevel: null (o registro recusa)', async () => {
    await expect(register({ name: 'orchestrator', freezeAtLevel: null })).rejects.toThrow(
      /lista de exceções é fechada/,
    );
    await expect(register({ name: 'executor-run', freezeAtLevel: null })).rejects.toThrow(
      /lista de exceções é fechada/,
    );
  });

  it('com o kill switch no nível 3, o worker isento continua trabalhando — e o comum continua congelado', async () => {
    await setLevel(3);
    await register({ name: 'channels-inbound', freezeAtLevel: null });
    await inst.queue.send(SINK_A, { n: 3 });
    await waitFor('o worker isento rodar com tudo parado', async () => ran.length === 1);
    expect(ran).toEqual([{ n: 3 }]);
  });

  it('o worker isento nem lê o nível: uma leitura que falha não cala o PARAR', async () => {
    const brokenPool = createPool(db.url('scheduler_rw'), { max: 1 });
    await brokenPool.end();
    await register({ name: 'channels-inbound', freezeAtLevel: null, db: brokenPool });
    await inst.queue.send(SINK_A, { n: 4 });
    await waitFor('o worker isento rodar sem ler o nível', async () => ran.length === 1);
    expect(ran).toEqual([{ n: 4 }]);
  });
});
