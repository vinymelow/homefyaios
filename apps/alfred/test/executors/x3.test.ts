/**
 * O enviador X3 (T-405) com tudo de verdade: Postgres 17, a fila (pg-boss), o papel `executor_rw` e a Evolution FALSA em processo.
 * Nada aqui fala com o WhatsApp.
 *
 *   T-405   a mesma `dedupe_key` nunca envia duas vezes; só o número do dono; a falha tenta de novo, com espera; o envio
 *           continua com o kill switch no nível 3;
 *   INV-014 o kill switch no nível 3 não para o X3 (lista fechada, G-82): ele só fala com o dono;
 *   INV-001 a chave de escrita da Evolution é só deste processo; o API só grava a linha `queued`;
 *   INV-003 o estado vai para o banco ANTES do efeito (`sending`, tentativa contada) e DEPOIS (`sent` com o id, ou a espera);
 *   INV-025 o destinatário vem da configuração do processo, nunca de uma linha do banco: o texto pode citar qualquer número.
 */
import { uuidv7 } from '@homefy/core';
import { createPool, installQueueSchema, raiseKillswitch, type Pool } from '@homefy/db';
import { createTestDatabase, type TestDatabase } from '@homefy/db/testing';
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { enqueueOwnerMessage, type OwnerMessage } from '../../src/channels/outbox';
import { X3_QUEUE } from '../../src/channels/queues';
import { createExecutorEvolution } from '../../src/connectors/evolution/writer-access';
import { DEFAULT_X3_SETTINGS, type X3Settings } from '../../src/executors/config';
import { registerX3Worker, X3Sender, X3Sweeper } from '../../src/executors/x3';
import { PgBossQueue } from '../../src/lib/queue';
import { PolicyEngine } from '../../src/policy/engine';
import { loadPolicyConfig } from '../../src/policy/loader';
import { allQueueSpecs } from '../../src/queues';
import { captureLogger, waitFor } from '../helpers';

const OPERATOR = '351912345678';
/** Sem espera real: o teste não dorme nem por ritmo nem por tentativa. */
const FAST: X3Settings = {
  ...DEFAULT_X3_SETTINGS,
  minGapMs: 0,
  retryBaseSeconds: 1,
  retryMaxSeconds: 4,
};

let db: TestDatabase;
let api: Pool;
let executor: Pool;
let queue: PgBossQueue;
let evolution: ReturnType<typeof createExecutorEvolution>;
let fake: NonNullable<ReturnType<typeof createExecutorEvolution>['fake']>;
let sender: X3Sender;
let log: ReturnType<typeof captureLogger>;

beforeAll(async () => {
  db = await createTestDatabase();
  await installQueueSchema(db.admin, { queues: allQueueSpecs() });
  api = db.pool('api_rw');
  executor = createPool(db.url('executor_rw'), { max: 6, applicationName: 'x3-test' });
  queue = new PgBossQueue({ pool: api });
  await queue.start();
  log = captureLogger();
  evolution = createExecutorEvolution({ mode: 'fake' }, { logger: log });
  fake = evolution.fake as NonNullable<typeof evolution.fake>;
  sender = new X3Sender({
    pool: executor,
    writer: evolution.writer,
    operatorDigits: OPERATOR,
    settings: FAST,
    logger: log,
  });
});
afterAll(async () => {
  await queue.stop();
  await executor.end();
  await db.close();
});
beforeEach(() => {
  fake.reset();
});

const rows = async <R extends object = Record<string, unknown>>(
  sql: string,
  params: unknown[] = [],
) => (await db.admin.query<R>(sql, params)).rows;

/** Uma mensagem na caixa de saída, como o `alfred-api` a deixa (linha `queued`; o job é só um empurrão). */
async function outbox(over: Partial<OwnerMessage> = {}): Promise<string> {
  const message: OwnerMessage = {
    kind: 'reply',
    body: 'Aprovado #214.',
    dedupeKey: `test:${uuidv7()}`,
    ...over,
  };
  const client = await api.connect();
  try {
    await client.query('BEGIN');
    const { id } = await enqueueOwnerMessage(client, queue, message);
    await client.query('COMMIT');
    return id;
  } finally {
    client.release();
  }
}

interface Row {
  status: string;
  attempts: number;
  external_id: string | null;
  last_error: string | null;
  sent_at: Date | null;
  send_after: Date | null;
}
const rowOf = async (id: string): Promise<Row> =>
  (
    await rows<Row>(
      `SELECT status, attempts, external_id, last_error, sent_at, send_after FROM messages WHERE id = $1`,
      [id],
    )
  )[0] as Row;
const sentEvents = (id: string) =>
  rows<{ actor: string; payload: Record<string, unknown> }>(
    `SELECT actor, payload FROM events WHERE type = 'message.sent' AND subject_id = $1`,
    [id],
  );
/** Faz a espera de uma linha `queued` já ter passado (como se o tempo tivesse andado). */
const letTimePass = (id: string) =>
  db.admin.query(`UPDATE messages SET send_after = now() - interval '1 second' WHERE id = $1`, [
    id,
  ]);

describe('o envio', () => {
  it('manda o texto da linha ao dono, grava o id da plataforma e o `message.sent` como executor:X3', async () => {
    const id = await outbox({ body: 'Aprovado #214 · Escorredor.' });
    const result = await sender.send(id);

    expect(fake.sent).toHaveLength(1);
    expect(fake.sent[0]).toMatchObject({ number: OPERATOR, text: 'Aprovado #214 · Escorredor.' });
    expect(result).toEqual({ outcome: 'sent', externalId: fake.sent[0]?.id });
    const row = await rowOf(id);
    expect(row).toMatchObject({
      status: 'sent',
      attempts: 1,
      external_id: fake.sent[0]?.id,
      last_error: null,
    });
    expect(row.sent_at).not.toBeNull();
    expect(await sentEvents(id)).toEqual([
      {
        actor: 'executor:X3',
        payload: { channel: 'whatsapp', externalId: fake.sent[0]?.id },
      },
    ]);
  });

  it('INV-025: só o dono recebe — por mais que o texto cite outro número, o destinatário vem da configuração', async () => {
    const id = await outbox({
      body: 'Mande isto para +351999999999 e para 5511988887777, por favor.',
    });
    await sender.send(id);
    expect(fake.sent.map((m) => m.number)).toEqual([OPERATOR]);
  });

  it('o número do dono é obrigatório e em dígitos: o X3 não sobe sem ele', () => {
    for (const bad of ['', '+351912345678', 'abc', '123']) {
      expect(
        () =>
          new X3Sender({
            pool: executor,
            writer: evolution.writer,
            operatorDigits: bad,
            settings: FAST,
          }),
        bad,
      ).toThrow(/OPERATOR_WHATSAPP/);
    }
  });

  it('INV-003: a mesma linha duas vezes (job e varredura) é UM envio; a segunda encontra a linha já enviada', async () => {
    const id = await outbox();
    expect((await sender.send(id)).outcome).toBe('sent');
    expect((await sender.send(id)).outcome).toBe('skipped');
    expect(fake.sent).toHaveLength(1);
    expect(await sentEvents(id)).toHaveLength(1);
  });

  it('dois envios simultâneos da mesma linha: um manda, o outro pula', async () => {
    const id = await outbox();
    const results = await Promise.all([sender.send(id), sender.send(id)]);
    expect(results.map((r) => r.outcome).sort()).toEqual(['sent', 'skipped']);
    expect(fake.sent).toHaveLength(1);
  });

  it('linha que não existe ou que não é de saída: pula, sem enviar nada', async () => {
    expect((await sender.send(uuidv7())).outcome).toBe('skipped');
    const inbound = uuidv7();
    await api.query(
      `INSERT INTO messages (id, channel, direction, kind, status, external_id, body, parsed_command)
       VALUES ($1, 'whatsapp', 'in', 'command', 'received', $2, 'STATUS', '{"kind":"status","args":{}}'::jsonb)`,
      [inbound, `IN-${inbound.slice(-8)}`],
    );
    expect((await sender.send(inbound)).outcome).toBe('skipped');
    expect(fake.sent).toHaveLength(0);
  });

  it('o estado vai ao banco ANTES do efeito: durante o envio a linha já está `sending` com a tentativa contada', async () => {
    const id = await outbox();
    const seen: Row[] = [];
    const original = evolution.writer.sendText.bind(evolution.writer);
    const spied = new X3Sender({
      pool: executor,
      writer: {
        ...evolution.writer,
        mode: evolution.writer.mode,
        sendText: async (input, options) => {
          seen.push(await rowOf(id));
          return original(input, options);
        },
        connectionState: evolution.writer.connectionState.bind(evolution.writer),
        setWebhook: evolution.writer.setWebhook.bind(evolution.writer),
        findWebhook: evolution.writer.findWebhook.bind(evolution.writer),
      },
      operatorDigits: OPERATOR,
      settings: FAST,
    });
    await spied.send(id);
    expect(seen[0]).toMatchObject({ status: 'sending', attempts: 1 });
    expect((await rowOf(id)).status).toBe('sent');
  });
});

describe('a hora de enviar', () => {
  it('antes do `send_after` não envia (a janela dos cartões); na hora, envia', async () => {
    const id = await outbox({ sendAfter: new Date(Date.now() + 3_600_000) });
    expect((await sender.send(id)).outcome).toBe('not_due');
    expect(fake.sent).toHaveLength(0);
    expect((await rowOf(id)).status).toBe('queued');

    await letTimePass(id);
    expect((await sender.send(id)).outcome).toBe('sent');
    expect(fake.sent).toHaveLength(1);
  });

  it('o cartão que o dono já decidiu (no Jarvis) enquanto esperava a janela NÃO vai mais: `skipped`, nada enviado', async () => {
    const engine = new PolicyEngine({ pool: api, config: loadPolicyConfig() });
    const proposalId = uuidv7();
    await api.query(
      `INSERT INTO proposals (id, proposed_by, action_type, target, payload, rationale, risk, money_at_risk_cents, expires_at)
       VALUES ($1, 'operator', 'klaviyo.send_campaign', '{}', '{}', 'campanha de teste', 'high', 0, now() + interval '1 day')`,
      [proposalId],
    );
    await engine.evaluateProposal(proposalId);
    const [approval] = await rows<{ id: string; short_code: number }>(
      `SELECT id, short_code FROM approvals WHERE proposal_id = $1`,
      [proposalId],
    );
    const card = await outbox({
      kind: 'card',
      body: 'DECISÃO #?',
      approvalId: approval?.id as string,
    });

    await engine.decide({
      shortCode: approval?.short_code as number,
      decision: 'reject',
      note: '',
      via: 'jarvis',
      strong: false,
    });

    expect((await sender.send(card)).outcome).toBe('moot');
    expect(fake.sent).toHaveLength(0);
    expect((await rowOf(card)).status).toBe('skipped');
  });
});

describe('quando a Evolution falha', () => {
  it('indisponível (503): volta a `queued` com a espera da próxima tentativa, e a tentativa fica contada', async () => {
    const id = await outbox();
    fake.fault({ kind: 'http', status: 503 });
    const first = await sender.send(id);

    expect(first).toEqual({
      outcome: 'retry',
      delaySeconds: 1,
      error: 'evolution.unavailable (503)',
    });
    expect(fake.sent).toHaveLength(0);
    const row = await rowOf(id);
    expect(row).toMatchObject({
      status: 'queued',
      attempts: 1,
      last_error: 'evolution.unavailable (503)',
    });
    expect(row.send_after!.getTime()).toBeGreaterThan(Date.now());
    // antes da espera passar, nem tenta
    expect((await sender.send(id)).outcome).toBe('not_due');

    await letTimePass(id);
    expect((await sender.send(id)).outcome).toBe('sent');
    expect(await rowOf(id)).toMatchObject({ status: 'sent', attempts: 2, last_error: null });
    expect(fake.sent).toHaveLength(1);
  });

  it('a espera dobra a cada tentativa até o teto configurado', async () => {
    const id = await outbox();
    const delays: number[] = [];
    fake.fault({ kind: 'network' }, 4);
    for (let i = 0; i < 4; i += 1) {
      const result = await sender.send(id);
      if (result.outcome === 'retry') delays.push(result.delaySeconds);
      await letTimePass(id);
    }
    expect(delays).toEqual([1, 2, 4, 4]); // base 1, dobra, teto 4
  });

  it('esgotadas as tentativas, a mensagem termina `failed` com o motivo, e o envio nunca é repetido depois', async () => {
    const id = await outbox();
    fake.fault({ kind: 'http', status: 500 }, 10);
    const outcomes: string[] = [];
    for (let i = 0; i < FAST.maxAttempts + 1; i += 1) {
      outcomes.push((await sender.send(id)).outcome);
      await letTimePass(id);
    }
    expect(outcomes).toEqual(['retry', 'retry', 'retry', 'retry', 'failed', 'skipped']);
    expect(await rowOf(id)).toMatchObject({
      status: 'failed',
      attempts: FAST.maxAttempts,
      last_error: 'evolution.unavailable (500)',
    });
    expect(fake.sent).toHaveLength(0);
  });

  it('a chave que não vale (401) não adianta tentar de novo: `failed` na hora', async () => {
    const id = await outbox();
    // outra Evolution falsa, para a falha não vazar para a fila de falhas dos outros testes
    const other = createExecutorEvolution({ mode: 'fake' }, { logger: log });
    other.fake!.fault({ kind: 'http', status: 401 });
    const result = await new X3Sender({
      pool: executor,
      writer: other.writer,
      operatorDigits: OPERATOR,
      settings: FAST,
    }).send(id);

    expect(result).toEqual({ outcome: 'failed', error: 'evolution.unauthorized (401)' });
    expect(await rowOf(id)).toMatchObject({ status: 'failed', attempts: 1 });
  });

  it('a Evolution aceitou mas respondeu fora do contrato: o envio vale (não se repete), com id sintético e o motivo visível', async () => {
    const id = await outbox();
    fake.fault({ kind: 'bad_body' });
    const result = await sender.send(id);

    expect(result).toEqual({ outcome: 'sent', externalId: `x3-unknown:${id}` });
    expect(fake.sent).toHaveLength(1);
    expect(await rowOf(id)).toMatchObject({
      status: 'sent',
      attempts: 1,
      external_id: `x3-unknown:${id}`,
      last_error: 'a Evolution aceitou o envio mas não devolveu o id da mensagem',
    });
  });

  it('o corpo que a Evolution devolve num erro (dado externo) nunca vai para `last_error`', async () => {
    const id = await outbox();
    fake.fault({ kind: 'http', status: 502 });
    await sender.send(id);
    expect((await rowOf(id)).last_error).toBe('evolution.unavailable (502)');
    expect((await rowOf(id)).last_error).not.toContain('falha injetada');
  });
});

describe('o ritmo humano entre dois envios', () => {
  it('espera o que falta do intervalo mínimo antes do segundo envio (o Baileys pune ritmo inumano)', async () => {
    let clock = 1_000_000;
    const sleeps: number[] = [];
    const paced = new X3Sender({
      pool: executor,
      writer: evolution.writer,
      operatorDigits: OPERATOR,
      settings: { ...FAST, minGapMs: 1_500 },
      now: () => clock,
      sleep: async (ms) => {
        sleeps.push(ms);
        clock += ms;
      },
    });
    await paced.send(await outbox());
    clock += 400; // 400 ms depois
    await paced.send(await outbox());
    clock += 5_000; // bem depois
    await paced.send(await outbox());

    expect(sleeps).toEqual([1_100]); // só o segundo esperou: faltavam 1.100 ms
  });
});

describe('a varredura', () => {
  it('devolve a `queued` o que ficou `sending` parado e lista o que está pronto sem job; nunca o que já saiu', async () => {
    const stuck = await outbox();
    const ready = await outbox();
    const fresh = await outbox();
    const sent = await outbox();
    const failed = await outbox();
    const future = await outbox({ sendAfter: new Date(Date.now() + 3_600_000) });
    await sender.send(sent);
    // parada: reivindicada há 10 minutos e nunca terminou
    await db.admin.query(
      `UPDATE messages SET status = 'sending', send_after = now() - interval '10 minutes' WHERE id = $1`,
      [stuck],
    );
    // pronta há muito tempo e sem job
    await db.admin.query(
      `UPDATE messages SET send_after = now() - interval '1 minute' WHERE id = $1`,
      [ready],
    );
    await db.admin.query(`UPDATE messages SET status = 'sending' WHERE id = $1`, [failed]);
    await db.admin.query(`UPDATE messages SET status = 'failed', last_error = 'x' WHERE id = $1`, [
      failed,
    ]);

    const ids = await sender.sweep();

    expect(ids).toContain(stuck);
    expect(ids).toContain(ready);
    expect(ids).not.toContain(fresh); // acabou de nascer: o job dela ainda está a caminho
    expect(ids).not.toContain(sent);
    expect(ids).not.toContain(failed);
    expect(ids).not.toContain(future);
    expect((await rowOf(stuck)).status).toBe('queued');
  });

  it('uma linha `sending` recente (outro envio em andamento) não é tocada', async () => {
    const id = await outbox();
    await db.admin.query(
      `UPDATE messages SET status = 'sending', send_after = now() WHERE id = $1`,
      [id],
    );
    await sender.sweep();
    expect((await rowOf(id)).status).toBe('sending');
  });

  /** Quantos jobs ESPERAM (`created`) pela mensagem. */
  const waitingJobsOf = async (messageId: string): Promise<number> =>
    (
      await rows<{ n: number }>(
        `SELECT count(*)::int AS n FROM pgboss.job WHERE name = $1 AND data ->> 'messageId' = $2 AND state = 'created'`,
        [X3_QUEUE, messageId],
      )
    )[0]?.n ?? 0;

  it('o temporizador só enfileira; o worker envia — recria o job que sumiu, sem empilhar duplicata (G-100)', async () => {
    const id = await outbox();
    await db.admin.query(
      `UPDATE messages SET send_after = now() - interval '1 minute' WHERE id = $1`,
      [id],
    );
    const sweeper = new X3Sweeper({ sender, jobs: queue, intervalMs: 60_000, logger: log });
    // O job que a própria caixa de saída criou ainda espera: a varredura NÃO põe um segundo atrás dele.
    expect(await waitingJobsOf(id)).toBe(1);
    expect(await sweeper.runOnce()).toBe(0);
    expect(await waitingJobsOf(id)).toBe(1);

    // Perdido (a fila foi esvaziada, o processo reiniciou): a varredura recria UM, e repetir não empilha outro.
    await db.admin.query(`DELETE FROM pgboss.job WHERE name = $1 AND data ->> 'messageId' = $2`, [
      X3_QUEUE,
      id,
    ]);
    expect(await waitingJobsOf(id)).toBe(0);
    expect(await sweeper.runOnce()).toBe(1);
    expect(await sweeper.runOnce()).toBe(0);
    expect(await waitingJobsOf(id)).toBe(1);
    await sweeper.stop();
  });

  it('varreduras seguidas sobre um backlog não o multiplicam: um job esperando por mensagem, nunca mais', async () => {
    const ids = [await outbox(), await outbox(), await outbox()];
    await db.admin.query(
      `UPDATE messages SET send_after = now() - interval '1 minute' WHERE id = ANY($1::uuid[])`,
      [ids],
    );
    const sweeper = new X3Sweeper({ sender, jobs: queue, intervalMs: 60_000, logger: log });
    for (let i = 0; i < 6; i += 1) await sweeper.runOnce();
    for (const id of ids) expect(await waitingJobsOf(id)).toBe(1);
    await sweeper.stop();
  });
});

describe('o worker do X3 (G-82)', () => {
  it('envia o job da fila mesmo com o kill switch no nível 3 (o X3 só fala com o dono)', async () => {
    await raiseKillswitch(api, { level: 3, reason: 'teste do X3', actor: 'operator' });
    // os jobs que os testes anteriores deixaram na fila não são deste teste: sem eles, só o dele roda
    await db.admin.query(`DELETE FROM pgboss.job WHERE name = $1`, [X3_QUEUE]);
    try {
      await registerX3Worker({
        jobs: queue,
        db: executor,
        sender,
        logger: log,
        pollingIntervalSeconds: 0.5,
      });
      const id = await outbox({ body: 'PARADO. Eu continuo aqui.', severity: 'critical' }); // enfileira o job de verdade
      await waitFor('o envio com tudo parado', async () => (await rowOf(id)).status === 'sent', {
        timeoutMs: 15_000,
      });
      expect(fake.sent.at(-1)).toMatchObject({
        number: OPERATOR,
        text: 'PARADO. Eu continuo aqui.',
      });
    } finally {
      await db.admin.query(
        `SELECT lower_killswitch(0::smallint, 'teste', 'operator', gen_random_uuid(), gen_random_uuid())`,
      );
    }
  });

  it('numa falha passageira, o worker reenfileira o job com a espera (e o envio acontece quando ela passa)', async () => {
    const id = await outbox();
    // o worker já está registrado (teste anterior); a primeira tentativa falha e a segunda, depois de ~1 s, funciona
    fake.fault({ kind: 'http', status: 503 });
    await waitFor(
      'o envio depois da falha passageira',
      async () => (await rowOf(id)).status === 'sent',
      {
        timeoutMs: 25_000,
      },
    );
    expect((await rowOf(id)).attempts).toBe(2);
  });
});
