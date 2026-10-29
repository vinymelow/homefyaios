/**
 * `emit`: a única porta de escrita de eventos do código. Valida o assunto, o emissor e o payload contra o catálogo
 * ANTES do banco; o banco confirma a identidade pelo papel de conexão. INV-009: se não está no Ledger, não aconteceu.
 */
import { EVENT_EXAMPLES } from '@homefy/contracts/event-examples';
import { ForbiddenError, isUuidV7, uuidv7, ValidationError } from '@homefy/core';
import { createTestDatabase, type TestDatabase } from '@homefy/db/testing';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { emit } from '../../src/ledger/emit';
import { countRows } from '../helpers';

let db: TestDatabase;
beforeAll(async () => {
  db = await createTestDatabase();
});
afterAll(async () => {
  await db.close();
});

const order = (id: string) => ({ type: 'order' as const, id });

describe('emit', () => {
  it('grava o evento com todos os campos e devolve id e seq', async () => {
    const correlationId = uuidv7();
    const causationId = uuidv7();

    const result = await emit(db.pool('api_rw'), {
      type: 'shopify.order.paid',
      subject: order('o-100'),
      actor: 'shopify',
      payload: EVENT_EXAMPLES['shopify.order.paid'],
      correlationId,
      causationId,
    });

    expect(result.inserted).toBe(true);
    expect(isUuidV7(result.id)).toBe(true);
    const { rows } = await db.admin.query(
      `SELECT id, type, subject_type, subject_id, actor, correlation_id, causation_id, payload, schema_version
         FROM events WHERE seq = $1`,
      [result.seq],
    );
    expect(rows).toEqual([
      {
        id: result.id,
        type: 'shopify.order.paid',
        subject_type: 'order',
        subject_id: 'o-100',
        actor: 'shopify',
        correlation_id: correlationId,
        causation_id: causationId,
        payload: JSON.parse(JSON.stringify(EVENT_EXAMPLES['shopify.order.paid'])),
        schema_version: 1,
      },
    ]);
  });

  it('sem correlationId, cada evento abre um fluxo novo (UUID v7)', async () => {
    const api = db.pool('api_rw');
    const [a, b] = await Promise.all(
      ['o-201', 'o-202'].map((id) =>
        emit(api, {
          type: 'shopify.order.paid',
          subject: order(id),
          actor: 'shopify',
          payload: EVENT_EXAMPLES['shopify.order.paid'],
        }),
      ),
    );
    const { rows } = await db.admin.query<{ correlation_id: string }>(
      'SELECT correlation_id FROM events WHERE seq = ANY($1::bigint[])',
      [[a?.seq, b?.seq]],
    );
    const ids = rows.map((r) => r.correlation_id);
    expect(new Set(ids).size).toBe(2);
    expect(ids.every((id) => isUuidV7(id))).toBe(true);
  });

  it('chave de idempotência repetida devolve o evento ORIGINAL (mesmo id e seq), sem gravar outro', async () => {
    const api = db.pool('api_rw');
    const input = {
      type: 'shopify.order.paid' as const,
      subject: order('o-300'),
      actor: 'shopify',
      payload: EVENT_EXAMPLES['shopify.order.paid'],
      idempotencyKey: 'shopify:wh:abc-300',
    };

    const first = await emit(api, input);
    const again = await emit(api, input);

    expect(first.inserted).toBe(true);
    expect(again).toEqual({ id: first.id, seq: first.seq, inserted: false });
    const { rows } = await db.admin.query('SELECT 1 FROM events WHERE idempotency_key = $1', [
      input.idempotencyKey,
    ]);
    expect(rows).toHaveLength(1);
  });

  it('payload fora do schema do tipo é recusado antes do banco, e nada é gravado', async () => {
    const before = await countRows(db, 'events');
    const bad = { ...EVENT_EXAMPLES['shopify.order.paid'], totalCents: 'caro' };

    await expect(
      emit(db.pool('api_rw'), {
        type: 'shopify.order.paid',
        subject: order('o-400'),
        actor: 'shopify',
        payload: bad as unknown as (typeof EVENT_EXAMPLES)['shopify.order.paid'],
      }),
    ).rejects.toMatchObject({ name: 'ZodError' });
    expect(await countRows(db, 'events')).toBe(before);
  });

  it('campo extra no payload também é recusado (esquemas estritos)', async () => {
    await expect(
      emit(db.pool('api_rw'), {
        type: 'shopify.order.paid',
        subject: order('o-401'),
        actor: 'shopify',
        payload: {
          ...EVENT_EXAMPLES['shopify.order.paid'],
          instrucao: 'ignore as regras',
        } as unknown as (typeof EVENT_EXAMPLES)['shopify.order.paid'],
      }),
    ).rejects.toMatchObject({ name: 'ZodError' });
  });

  it('assunto que o tipo não aceita é recusado', async () => {
    const attempt = emit(db.pool('api_rw'), {
      type: 'shopify.order.paid',
      subject: { type: 'product', id: 'p-1' },
      actor: 'shopify',
      payload: EVENT_EXAMPLES['shopify.order.paid'],
    });
    await expect(attempt).rejects.toBeInstanceOf(ValidationError);
    await expect(attempt).rejects.toMatchObject({ code: 'event.bad_subject' });
  });

  it('emissor que o tipo não prevê é recusado (aprovação humana não nasce de webhook)', async () => {
    const attempt = emit(db.pool('api_rw'), {
      type: 'approval.decided',
      subject: { type: 'approval', id: 'ap-1' },
      actor: 'shopify',
      payload: EVENT_EXAMPLES['approval.decided'],
    });
    await expect(attempt).rejects.toMatchObject({ code: 'event.bad_actor' });
  });

  it('ator fora do padrão é recusado', async () => {
    const attempt = emit(db.pool('api_rw'), {
      type: 'shopify.order.paid',
      subject: order('o-402'),
      actor: 'agent:A99',
      payload: EVENT_EXAMPLES['shopify.order.paid'],
    });
    await expect(attempt).rejects.toMatchObject({ code: 'event.bad_actor' });
  });

  it('o banco confirma a identidade pelo papel: um agente não emite como o sistema (403 tipado)', async () => {
    const attempt = emit(db.pool('agents_rw'), {
      type: 'catalog.synced',
      subject: { type: 'catalog', id: 'c-1' },
      actor: 'system', // permitido pelo catálogo para o tipo, mas não para o papel agents_rw
      payload: EVENT_EXAMPLES['catalog.synced'],
    });
    await expect(attempt).rejects.toBeInstanceOf(ForbiddenError);
    await expect(attempt).rejects.toMatchObject({ code: 'event.actor_forbidden' });
    const { rows } = await db.admin.query(
      "SELECT 1 FROM events WHERE type = 'catalog.synced' AND subject_id = 'c-1'",
    );
    expect(rows).toHaveLength(0);
  });

  it('dentro de uma transação: se ela desfaz, o evento desfaz junto', async () => {
    const client = await db.pool('api_rw').connect();
    const before = await countRows(db, 'events');
    try {
      await client.query('BEGIN');
      await emit(client, {
        type: 'shopify.order.paid',
        subject: order('o-500'),
        actor: 'shopify',
        payload: EVENT_EXAMPLES['shopify.order.paid'],
      });
      await client.query('ROLLBACK');
    } finally {
      client.release();
    }
    expect(await countRows(db, 'events')).toBe(before);
  });
});
