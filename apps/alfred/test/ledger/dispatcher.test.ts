/**
 * INV-022 — Roteamento exatamente-uma-vez do Ledger.
 *
 * Cada evento vira UM job por assinante: nem zero (perdido), nem dois (duplicado), mesmo com dois despachantes
 * competindo, notificação perdida, queda no meio do caminho e fila que falha. Tudo no Postgres 17 real, com o
 * pg-boss real, conectado COMO o papel `scheduler_rw` (privilégios de produção).
 */
import { uuidv7 } from '@homefy/core';
import { appendEvent } from '@homefy/db';
import { createTestDatabase, type TestDatabase } from '@homefy/db/testing';
import pg from 'pg';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { makeSubscriptions } from '../../src/ledger/subscriptions';
import {
  captureLogger,
  countRows,
  createSinkQueues,
  decorate,
  emitMany,
  emitSample,
  expectedJobKeys,
  jobCounts,
  SINK_A,
  SINK_B,
  sleep,
  startInstance,
  SUBSCRIBERS,
  waitFor,
  type Instance,
} from '../helpers';

// `catalog.synced` não tem consumidor de propósito: o despachante precisa marcá-lo como despachado sem criar job.
const subscriptions = makeSubscriptions({
  'shopify.product.updated': [SUBSCRIBERS.a],
  'shopify.order.paid': [SUBSCRIBERS.a, SUBSCRIBERS.b],
});

let db: TestDatabase;
const instances: Instance[] = [];

beforeEach(async () => {
  db = await createTestDatabase();
  await createSinkQueues(db);
});

afterEach(async () => {
  await Promise.all(instances.splice(0).map((i) => i.close()));
  await db.close();
});

async function instance(
  name: string,
  options: Parameters<typeof startInstance>[3] = {},
): Promise<Instance> {
  const i = await startInstance(db, name, subscriptions, options);
  instances.push(i);
  return i;
}

/** Prova de INV-022: o conjunto de jobs é EXATAMENTE o esperado e cada par aparece uma única vez. */
async function expectExactlyOnce(): Promise<void> {
  const jobs = await jobCounts(db, [SINK_A, SINK_B]);
  const expected = await expectedJobKeys(db, subscriptions);
  expect([...jobs.keys()].sort()).toEqual(expected);
  expect([...jobs.values()].filter((n) => n !== 1)).toEqual([]);
  expect(await countRows(db, 'event_dispatch')).toBe(await countRows(db, 'events'));
}

describe('INV-022 · exatamente uma vez', () => {
  it('1.000 eventos, dois despachantes em paralelo: um job por (evento, assinante), nenhum perdido', async () => {
    const api = db.pool('api_rw');
    await emitMany(api, 1000);
    // Lotes pequenos para os dois competirem por quase todos os lotes.
    const [one, two] = await Promise.all([
      instance('scheduler-1', { batchSize: 37 }),
      instance('scheduler-2', { batchSize: 37 }),
    ]);

    const [claimedByOne, claimedByTwo] = await Promise.all([
      one.dispatcher.drain({ deep: true }),
      two.dispatcher.drain({ deep: true }),
    ]);

    expect(claimedByOne + claimedByTwo).toBe(1000); // cada evento reivindicado por exatamente um dos dois
    await expectExactlyOnce();
    const jobs = await jobCounts(db, [SINK_A, SINK_B]);
    expect(jobs.size).toBe(334 + 333 * 2); // product.updated:334 · order.paid:333 (x2) · catalog.synced:333 (0)
  });

  it('repetir a varredura depois de tudo despachado não cria nada', async () => {
    await emitMany(db.pool('api_rw'), 60);
    const one = await instance('scheduler-1');
    expect(await one.dispatcher.drain({ deep: true })).toBe(60);
    expect(await one.dispatcher.drain({ deep: true })).toBe(0);
    expect(await one.dispatcher.drain()).toBe(0);
    await expectExactlyOnce();
  });

  it('eventos novos durante a execução chegam pelo LISTEN, sem esperar a varredura', async () => {
    // Varreduras a cada 60 s: só o NOTIFY pode explicar um job aparecer em poucos segundos.
    const one = await instance('scheduler-1', { sweepMs: 60_000, deepSweepMs: 600_000 });
    await one.dispatcher.start();

    const created = await emitSample(db.pool('api_rw'), 'shopify.order.paid', 1);

    await waitFor(
      'jobs do evento novo',
      async () => (await jobCounts(db, [SINK_A, SINK_B])).size === 2,
    );
    const jobs = await jobCounts(db, [SINK_A, SINK_B]);
    expect([...jobs.keys()].sort()).toEqual([`${created.id}:sink-a`, `${created.id}:sink-b`]);
  });

  it('dois despachantes iniciados escutando, com produtores concorrentes: 1.000 eventos, zero duplicados', async () => {
    const [one, two] = await Promise.all([
      instance('scheduler-1', { sweepMs: 150, batchSize: 50 }),
      instance('scheduler-2', { sweepMs: 150, batchSize: 50 }),
    ]);
    await Promise.all([one.dispatcher.start(), two.dispatcher.start()]);

    const api = db.pool('api_rw');
    await Promise.all([emitMany(api, 500, { from: 0 }), emitMany(api, 500, { from: 500 })]);

    await waitFor(
      'todos os eventos despachados',
      async () => (await countRows(db, 'event_dispatch')) === 1000,
      {
        timeoutMs: 30_000,
      },
    );
    await one.dispatcher.drain({ deep: true });
    await two.dispatcher.drain({ deep: true });
    await expectExactlyOnce();
  });

  it('se o enfileiramento falha no meio do lote, a reivindicação desfaz junto: nada se perde, nada duplica', async () => {
    await emitMany(db.pool('api_rw'), 12);
    let sends = 0;
    let failOn: number | null = 5;
    const flaky = decorate((inner) => ({
      send: (queue, data, options) => {
        sends += 1;
        if (sends === failOn)
          return Promise.reject(new Error('fila indisponível (falha injetada no teste)'));
        return inner.send(queue, data, options);
      },
    }));
    const one = await instance('scheduler-1', { queue: flaky });

    await expect(one.dispatcher.drain({ deep: true })).rejects.toThrow('falha injetada');
    // As 4 primeiras tentativas JÁ tinham entrado na transação: nenhuma pode ter sobrado.
    expect(await countRows(db, 'event_dispatch')).toBe(0);
    expect((await jobCounts(db, [SINK_A, SINK_B])).size).toBe(0);

    failOn = null; // a fila volta
    expect(await one.dispatcher.drain({ deep: true })).toBe(12);
    await expectExactlyOnce();
  });

  it('processo que cai segurando a reivindicação não perde nem duplica: o outro assume ao fim da transação', async () => {
    await emitMany(db.pool('api_rw'), 40);
    const crasher = new pg.Client({ connectionString: db.url('scheduler_rw') });
    crasher.on('error', () => undefined); // a conexão será derrubada de propósito
    await crasher.connect();
    await crasher.query('BEGIN');
    await crasher.query('INSERT INTO event_dispatch (event_seq) SELECT seq FROM events'); // reivindicou tudo, sem commit
    const pid = (await crasher.query<{ pid: number }>('SELECT pg_backend_pid() AS pid')).rows[0]
      ?.pid;

    const survivor = await instance('scheduler-2');
    const draining = survivor.dispatcher.drain({ deep: true });
    const state = await Promise.race([draining, sleep(500).then(() => 'esperando' as const)]);
    expect(state).toBe('esperando'); // enquanto a reivindicação está aberta, ninguém mais a leva
    expect((await jobCounts(db, [SINK_A, SINK_B])).size).toBe(0);

    await db.admin.query('SELECT pg_terminate_backend($1)', [pid]); // o processo "morre": a transação desfaz

    expect(await draining).toBe(40);
    await expectExactlyOnce();
  });

  it('evento sem assinante é marcado como despachado e não cria job', async () => {
    const created = await emitSample(db.pool('api_rw'), 'catalog.synced', 1);
    const one = await instance('scheduler-1');

    expect(await one.dispatcher.drain({ deep: true })).toBe(1);

    const { rows } = await db.admin.query('SELECT 1 FROM event_dispatch WHERE event_seq = $1', [
      created.seq,
    ]);
    expect(rows).toHaveLength(1);
    expect((await jobCounts(db, [SINK_A, SINK_B])).size).toBe(0);
  });
});

describe('varreduras: rápida (janela) e profunda', () => {
  it('evento confirmado tarde, DENTRO da janela, é achado pela varredura rápida', async () => {
    const late = await db.pool('api_rw').connect();
    try {
      await late.query('BEGIN');
      const lateEvent = await emitSample(late, 'shopify.product.updated', 900); // seq baixo, ainda sem commit
      await emitMany(db.pool('api_rw'), 3);
      const one = await instance('scheduler-1'); // janela padrão: 5.000
      expect(await one.dispatcher.drain()).toBe(3);

      await late.query('COMMIT');
      expect(await one.dispatcher.drain()).toBe(1);
      const { rows } = await db.admin.query('SELECT 1 FROM event_dispatch WHERE event_seq = $1', [
        lateEvent.seq,
      ]);
      expect(rows).toHaveLength(1);
    } finally {
      late.release();
    }
    await expectExactlyOnce();
  });

  it('evento confirmado tarde, FORA da janela, só a varredura profunda acha', async () => {
    const late = await db.pool('api_rw').connect();
    try {
      await late.query('BEGIN');
      await emitSample(late, 'shopify.order.paid', 900);
      await emitMany(db.pool('api_rw'), 10);
      const one = await instance('scheduler-1', { windowSeqs: 3 });
      expect(await one.dispatcher.drain()).toBe(10);

      await late.query('COMMIT');
      expect(await one.dispatcher.drain()).toBe(0); // seq muito atrás do maior despachado: fora da janela
      expect(await one.dispatcher.drain({ deep: true })).toBe(1);
    } finally {
      late.release();
    }
    await expectExactlyOnce();
  });

  it('o start() faz a varredura profunda: recupera o que ficou pendente com o processo fora', async () => {
    await emitMany(db.pool('api_rw'), 25);
    const one = await instance('scheduler-1', { sweepMs: 60_000, deepSweepMs: 600_000 });

    await one.dispatcher.start();

    await expectExactlyOnce();
  });

  it('chamadas simultâneas na mesma instância se fundem numa só passada, que ainda pega o que chegou no meio', async () => {
    const api = db.pool('api_rw');
    await emitMany(api, 10);
    let release!: () => void;
    const gate = new Promise<void>((resolve) => {
      release = resolve;
    });
    let inside!: () => void;
    const reachedFirstBatch = new Promise<void>((resolve) => {
      inside = resolve;
    });
    const gated = decorate((inner) => ({
      send: async (queue, data, options) => {
        inside();
        await gate; // segura o primeiro lote com a reivindicação aberta
        return inner.send(queue, data, options);
      },
    }));
    const one = await instance('scheduler-1', { queue: gated, batchSize: 10 });

    const first = one.dispatcher.drain();
    await reachedFirstBatch;
    await emitMany(api, 10, { from: 10 }); // chega enquanto a primeira passada está em andamento
    const second = one.dispatcher.drain();
    expect(second).toBe(first); // a segunda chamada reaproveita a passada em curso
    release();

    expect(await first).toBe(20);
    await expectExactlyOnce();
  });
});

describe('robustez do despachante', () => {
  it('evento de um tipo que esta versão do código não conhece não trava os demais e é avisado', async () => {
    // Um banco mais novo que o código (deploy em andamento): o tipo existe no catálogo do banco, não no código.
    await db.admin.query(
      `INSERT INTO event_types (type, added_in) VALUES ('zz.future_event', 'M9')`,
    );
    const api = db.pool('api_rw');
    await appendEvent(api, {
      id: uuidv7(),
      type: 'zz.future_event',
      subjectType: 'component',
      subjectId: 'x',
      actor: 'system',
      correlationId: uuidv7(),
      payload: {},
    });
    await emitMany(api, 9);
    const logger = captureLogger();
    const one = await instance('scheduler-1', { logger });

    expect(await one.dispatcher.drain({ deep: true })).toBe(9);

    const { rows } = await db.admin.query(
      `SELECT 1 FROM events e WHERE e.type = 'zz.future_event'
         AND NOT EXISTS (SELECT 1 FROM event_dispatch d WHERE d.event_seq = e.seq)`,
    );
    expect(rows).toHaveLength(1); // segue pendente, intacto, para a versão que o conhecer
    expect(
      logger.entries.filter(
        (l) => l.level === 'warn' && JSON.stringify(l.obj).includes('zz.future_event'),
      ),
    ).toHaveLength(1);
  });

  it('se a conexão do LISTEN cai, o despachante reconecta e volta a ser acordado pelo NOTIFY', async () => {
    const logger = captureLogger();
    const one = await instance('scheduler-1', { sweepMs: 60_000, deepSweepMs: 600_000, logger });
    await one.dispatcher.start();

    const listeners = `SELECT pid FROM pg_stat_activity WHERE application_name = 'alfred-dispatcher' AND datname = $1`;
    const before = (await db.admin.query<{ pid: number }>(listeners, [db.name])).rows;
    expect(before).toHaveLength(1);
    await db.admin.query('SELECT pg_terminate_backend($1)', [before[0]?.pid]);

    await waitFor('a reconexão do LISTEN', async () => {
      const now = (await db.admin.query<{ pid: number }>(listeners, [db.name])).rows;
      return now.length === 1 && now[0]?.pid !== before[0]?.pid;
    });
    expect(logger.entries.some((l) => l.level === 'warn' && l.msg?.includes('reconectando'))).toBe(
      true,
    );

    const created = await emitSample(db.pool('api_rw'), 'shopify.product.updated', 3);
    await waitFor('o job do evento emitido após a reconexão', async () =>
      (await jobCounts(db, [SINK_A, SINK_B])).has(`${created.id}:sink-a`),
    );
  });

  it('um worker consome o job despachado (a fila funciona de ponta a ponta com os privilégios reais)', async () => {
    const one = await instance('scheduler-1');
    const received: unknown[] = [];
    await one.queue.work(
      SINK_A,
      async (job) => {
        received.push(job.data);
      },
      { pollingIntervalSeconds: 0.5 },
    );

    const created = await emitSample(db.pool('api_rw'), 'shopify.product.updated', 7);
    await one.dispatcher.drain({ deep: true });

    await waitFor('o worker receber o job', async () => received.length === 1);
    expect(received[0]).toMatchObject({
      eventId: created.id,
      seq: created.seq,
      type: 'shopify.product.updated',
      subscriber: 'sink-a',
    });
    await waitFor('job concluído', async () => {
      const { rows } = await db.admin.query<{ state: string }>(
        `SELECT state FROM pgboss.job WHERE name = $1`,
        [SINK_A],
      );
      return rows.length === 1 && rows[0]?.state === 'completed';
    });
  });

  it('start() recusa subir se uma fila de assinante não existe (o migrador as cria)', async () => {
    const orphan = makeSubscriptions({
      'shopify.product.updated': [{ name: 'orfa', queue: 'test.nao_existe' }],
    });
    const i = await startInstance(db, 'scheduler-orfa', orphan);
    instances.push(i);
    await expect(i.dispatcher.start()).rejects.toThrow('filas inexistentes: test.nao_existe');
  });

  it('o despachante só escreve onde a matriz permite: scheduler_rw não altera eventos', async () => {
    const one = await instance('scheduler-1');
    await expect(one.pool.query('DELETE FROM events')).rejects.toThrow(
      /permission denied|append-only/,
    );
    await expect(one.pool.query('UPDATE events SET actor = $1', ['operator'])).rejects.toThrow(
      /permission denied/,
    );
  });
});
