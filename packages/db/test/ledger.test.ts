import { uuidv7 } from '@homefy/core';
import pg from 'pg';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { appendEvent } from '../src/ledger';
import { ROLE_NAMES, type RoleName } from '../src/roles/matrix';
import { createTestDatabase, type TestDatabase } from '../src/testing/harness';
import { count, dbError, expectDenied, newEvent } from './helpers';

let db: TestDatabase;
beforeAll(async () => {
  db = await createTestDatabase();
});
afterAll(async () => {
  await db.close();
});

describe('INV-009 — o Ledger é somente-inserção', () => {
  beforeAll(async () => {
    await appendEvent(db.pool('api_rw'), newEvent({ idempotencyKey: 'seed:append-only' }));
  });

  it('UPDATE falha pelo gatilho, até para o dono do esquema', async () => {
    const e = await dbError(db.admin.query(`UPDATE events SET actor = 'operator'`));
    expect(e.message).toContain('events is append-only');
  });

  it('DELETE falha pelo gatilho, até para o dono do esquema', async () => {
    const e = await dbError(db.admin.query(`DELETE FROM events`));
    expect(e.message).toContain('events is append-only');
  });

  it('TRUNCATE falha em duas camadas: a chave estrangeira e o gatilho', async () => {
    // 1. sem CASCADE, o Postgres já recusa porque event_dispatch e webhook_receipts referenciam events
    const plain = await dbError(db.admin.query(`TRUNCATE events`));
    expect(plain.message).toContain(
      'cannot truncate a table referenced in a foreign key constraint',
    );
    // 2. com CASCADE a FK deixa de proteger; quem barra é o gatilho BEFORE TRUNCATE
    const cascade = await dbError(db.admin.query(`TRUNCATE events CASCADE`));
    expect(cascade.message).toContain('events is append-only');
  });

  it.each(ROLE_NAMES)('%s não tem INSERT, UPDATE, DELETE nem TRUNCATE em events', async (role) => {
    const pool = db.pool(role);
    await expectDenied(
      pool.query(
        `INSERT INTO events (id, type, subject_type, subject_id, actor, correlation_id, payload)
         VALUES ($1, 'health.degraded', 'c', 's', 'system', $1, '{}')`,
        [uuidv7()],
      ),
    );
    await expectDenied(pool.query(`UPDATE events SET actor = 'system'`));
    await expectDenied(pool.query(`DELETE FROM events`));
    await expectDenied(pool.query(`TRUNCATE events`));
  });

  it.each(ROLE_NAMES)('%s não consegue desligar o gatilho (não é o dono)', async (role) => {
    await expectDenied(
      db.pool(role).query(`ALTER TABLE events DISABLE TRIGGER events_append_only`),
    );
  });
});

describe('INV-005 — append_event valida o tipo, a identidade e o formato', () => {
  it('grava o evento e devolve a posição (seq) no Ledger', async () => {
    const input = newEvent({
      type: 'product.stage.changed',
      subjectType: 'product',
      subjectId: 'p-1',
      actor: 'operator',
      causationId: uuidv7(),
      payload: { from: 'SUBMITTED', to: 'INTAKE', reason: 'novo produto' },
    });
    const result = await appendEvent(db.pool('api_rw'), input);
    expect(result.inserted).toBe(true);
    expect(typeof result.seq).toBe('number');

    const { rows } = await db.admin.query(`SELECT * FROM events WHERE seq = $1`, [result.seq]);
    expect(rows[0]).toMatchObject({
      id: input.id,
      type: 'product.stage.changed',
      subject_type: 'product',
      subject_id: 'p-1',
      actor: 'operator',
      correlation_id: input.correlationId,
      causation_id: input.causationId,
      schema_version: 1,
      payload: { from: 'SUBMITTED', to: 'INTAKE', reason: 'novo produto' },
    });
    expect(rows[0].ts).toBeInstanceOf(Date);
  });

  it('o seq cresce a cada evento', async () => {
    const a = await appendEvent(db.pool('api_rw'), newEvent());
    const b = await appendEvent(db.pool('api_rw'), newEvent());
    expect(b.seq).toBeGreaterThan(a.seq);
  });

  it('recusa um tipo fora do catálogo', async () => {
    const e = await dbError(appendEvent(db.pool('api_rw'), newEvent({ type: 'ninguem.conhece' })));
    expect(e.sqlstate).toBe('22023');
    expect(e.message).toContain('unknown event type');
  });

  it('recusa payload que não seja um objeto JSON', async () => {
    for (const payload of [[1, 2], 'texto', 42, null]) {
      const e = await dbError(appendEvent(db.pool('api_rw'), newEvent({ payload })));
      expect(e.sqlstate, JSON.stringify(payload)).toMatch(/^(23514|23502)$/); // check ou not-null
    }
  });

  it('recusa um ator com formato inválido, mesmo para o administrador', async () => {
    const e = await dbError(
      db.admin.query(
        `SELECT * FROM append_event($1,'health.degraded','c','s','hacker',$2,NULL,NULL,'{}')`,
        [uuidv7(), uuidv7()],
      ),
    );
    expect(e.sqlstate).toBe('23514');
  });

  it('recusa chave de idempotência acima de 200 caracteres', async () => {
    const e = await dbError(
      appendEvent(db.pool('api_rw'), newEvent({ idempotencyKey: 'k'.repeat(201) })),
    );
    expect(e.sqlstate).toBe('23514');
  });

  it('recusa o mesmo id com outra chave (duplicata de verdade, não idempotência)', async () => {
    const id = uuidv7();
    await appendEvent(db.pool('api_rw'), newEvent({ id }));
    const e = await dbError(appendEvent(db.pool('api_rw'), newEvent({ id })));
    expect(e.sqlstate).toBe('23505');
  });

  describe('identidade do emissor por papel (um processo comprometido não forja outro)', () => {
    const cases: Record<RoleName, { allowed: string[]; forbidden: string[] }> = {
      api_rw: {
        allowed: ['operator', 'shopify', 'meta', 'tiktok', 'system', 'engine:E1', 'engine:E3'],
        forbidden: ['agent:A1', 'executor:X1'],
      },
      agents_rw: {
        allowed: ['agent:A0', 'agent:A5', 'agent:A9'],
        forbidden: ['operator', 'system', 'engine:E1', 'executor:X1', 'shopify'],
      },
      executor_rw: {
        allowed: ['executor:X1', 'executor:X5'],
        forbidden: ['operator', 'system', 'agent:A1', 'engine:E2'],
      },
      scheduler_rw: {
        allowed: ['system'],
        forbidden: ['operator', 'agent:A1', 'executor:X1', 'shopify'],
      },
      // M11 (ADR-051): o updater tem o socket do Docker, mas no Ledger é só `system`.
      updater_rw: {
        allowed: ['system'],
        forbidden: ['operator', 'agent:A1', 'executor:X1', 'engine:E3'],
      },
    };

    for (const role of ROLE_NAMES) {
      it(`${role} emite só como ${cases[role].allowed.slice(0, 2).join(', ')}…`, async () => {
        for (const actor of cases[role].allowed) {
          const r = await appendEvent(db.pool(role), newEvent({ actor }));
          expect(r.inserted, `${role} como ${actor}`).toBe(true);
        }
        for (const actor of cases[role].forbidden) {
          const e = await dbError(appendEvent(db.pool(role), newEvent({ actor })));
          expect(e.sqlstate, `${role} como ${actor}`).toBe('42501');
        }
      });
    }

    it('o administrador (migrador, scripts) pode emitir como qualquer ator válido', async () => {
      const r = await appendEvent(db.admin, newEvent({ actor: 'executor:X3' }));
      expect(r.inserted).toBe(true);
    });
  });

  describe('idempotência por chave', () => {
    it('repetir a chave devolve o evento original e não grava de novo', async () => {
      const key = `shopify:wh:${uuidv7()}`;
      const first = await appendEvent(
        db.pool('api_rw'),
        newEvent({ idempotencyKey: key, actor: 'shopify' }),
      );
      const again = await appendEvent(
        db.pool('api_rw'),
        newEvent({ idempotencyKey: key, actor: 'shopify' }),
      );
      expect(first.inserted).toBe(true);
      expect(again).toEqual({ seq: first.seq, inserted: false });
      expect(await count(db.admin, 'events', `idempotency_key = '${key}'`)).toBe(1);
    });

    it('sem chave, cada chamada grava um evento novo', async () => {
      const before = await count(db.admin, 'events', `type = 'briefing.sent'`);
      await appendEvent(
        db.pool('api_rw'),
        newEvent({ type: 'briefing.sent', payload: { kind: 'morning', period: 'a' } }),
      );
      await appendEvent(
        db.pool('api_rw'),
        newEvent({ type: 'briefing.sent', payload: { kind: 'morning', period: 'a' } }),
      );
      expect(await count(db.admin, 'events', `type = 'briefing.sent'`)).toBe(before + 2);
    });
  });
});

describe('Ledger — NOTIFY e concorrência', () => {
  async function listener(): Promise<{ received: string[]; stop(): Promise<void> }> {
    const client = new pg.Client({ connectionString: db.url('api_rw') });
    await client.connect();
    const received: string[] = [];
    client.on('notification', (n) => {
      if (n.channel === 'events_new' && n.payload) received.push(n.payload);
    });
    await client.query('LISTEN events_new');
    return { received, stop: () => client.end() };
  }

  it('avisa quem escuta com o seq do evento, depois do COMMIT', async () => {
    const l = await listener();
    const { seq } = await appendEvent(db.pool('api_rw'), newEvent());
    await expect.poll(() => l.received).toContain(String(seq));
    await l.stop();
  });

  it('não avisa nada se a transação for desfeita (NOTIFY é transacional)', async () => {
    const l = await listener();
    const client = await db.pool('api_rw').connect();
    await client.query('BEGIN');
    await appendEvent(client, newEvent());
    await client.query('ROLLBACK');
    client.release();
    const marker = await appendEvent(db.pool('api_rw'), newEvent()); // um evento depois, para saber que já deu tempo
    await expect.poll(() => l.received).toContain(String(marker.seq));
    expect(l.received).toEqual([String(marker.seq)]);
    await l.stop();
  });

  it('50 escritas simultâneas geram 50 posições distintas', async () => {
    const results = await Promise.all(
      Array.from({ length: 50 }, () =>
        appendEvent(
          db.pool('api_rw'),
          newEvent({
            type: 'metrics.ingested',
            payload: { platform: 'meta', date: '2026-10-10', rows: 1 },
          }),
        ),
      ),
    );
    expect(new Set(results.map((r) => r.seq)).size).toBe(50);
  });

  it('as tabelas do Ledger têm o formato esperado', async () => {
    const { rows } = await db.admin.query<{ column_name: string; data_type: string }>(
      `SELECT column_name, data_type FROM information_schema.columns
        WHERE table_name = 'events' ORDER BY ordinal_position`,
    );
    expect(Object.fromEntries(rows.map((r) => [r.column_name, r.data_type]))).toEqual({
      seq: 'bigint',
      id: 'uuid',
      ts: 'timestamp with time zone',
      type: 'text',
      schema_version: 'smallint',
      subject_type: 'text',
      subject_id: 'text',
      actor: 'text',
      correlation_id: 'uuid',
      causation_id: 'uuid',
      idempotency_key: 'text',
      payload: 'jsonb',
    });
  });
});
