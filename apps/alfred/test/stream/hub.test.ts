/** Hub do SSE: quadro do contrato, início sem reenviar o passado e janela de sobreposição. */
import { StreamEvent } from '@homefy/contracts';
import { createTestDatabase, type TestDatabase } from '@homefy/db/testing';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { EventHub, toStreamEvent } from '../../src/stream/hub';
import { emitMany, emitSample, sleep, waitFor } from '../helpers';

describe('quadro do SSE', () => {
  const row = {
    seq: 1,
    id: '0197a5c0-0000-7000-8000-000000000001',
    type: 'catalog.synced',
    ts: new Date('2026-10-10T12:00:00.000Z'),
    subject_type: 'catalog',
    subject_id: 'c-1',
    actor: 'system',
    correlation_id: '0197a5c0-0000-7000-8000-000000000002',
    payload: { ok: true } as Record<string, unknown>,
  };

  it('converte a linha do Ledger no formato do contrato', () => {
    expect(StreamEvent.parse(toStreamEvent(row))).toMatchObject({
      seq: 1,
      type: 'catalog.synced',
      ts: '2026-10-10T12:00:00.000Z',
      subject: { type: 'catalog', id: 'c-1' },
      payload: { ok: true },
    });
  });

  it('payload acima de 8 KB sai como { truncated: true }; abaixo disso, intacto', () => {
    expect(toStreamEvent({ ...row, payload: { lixo: 'x'.repeat(9_000) } })?.payload).toEqual({
      truncated: true,
    });
    expect(toStreamEvent({ ...row, payload: { lixo: 'x'.repeat(7_000) } })?.payload).toHaveProperty(
      'lixo',
    );
  });

  it('tipo que esta versão não conhece não vai ao stream', () => {
    expect(toStreamEvent({ ...row, type: 'tipo.futuro' })).toBeNull();
  });
});

describe('EventHub', () => {
  let db: TestDatabase;
  beforeAll(async () => {
    db = await createTestDatabase();
  });
  afterAll(async () => {
    await db.close();
  });

  const startHub = (overlapSeqs = 200) =>
    new EventHub({
      pool: db.pool('api_rw'),
      listenUrl: db.url('api_rw'),
      sweepMs: 100,
      overlapSeqs,
    });

  it('ao iniciar, o que já existia não é reenviado como novidade', async () => {
    await emitMany(db.pool('api_rw'), 30);
    const hub = startHub();
    const got: number[] = [];
    await hub.subscribe((events) => got.push(...events.map((e) => e.seq)));
    await sleep(350); // algumas varreduras

    expect(got).toEqual([]);
    const fresh = (await emitSample(db.pool('api_rw'), 'catalog.synced', 1)).seq;
    await waitFor('o evento novo', async () => got.includes(fresh));
    expect(got).toEqual([fresh]);
    await hub.stop();
  });

  it('um evento só sai uma vez, mesmo relido pela sobreposição em várias varreduras', async () => {
    const hub = startHub(50);
    const got: number[] = [];
    await hub.subscribe((events) => got.push(...events.map((e) => e.seq)));
    const batch = await emitMany(db.pool('api_rw'), 40);
    await waitFor('todos', async () => batch.every((e) => got.includes(e.seq)));
    await sleep(400);

    expect(got).toHaveLength(40);
    expect(new Set(got).size).toBe(40);
    await hub.stop();
  });

  it('conta e libera ouvintes; o lote nunca é menor que a sobreposição', async () => {
    const hub = new EventHub({
      pool: db.pool('api_rw'),
      listenUrl: db.url('api_rw'),
      overlapSeqs: 100,
      batchSize: 10,
    });
    const off = await hub.subscribe(() => undefined);
    expect(hub.listenerCount).toBe(1);
    off();
    expect(hub.listenerCount).toBe(0);
    // com lote 10 e sobreposição 100, o lote sobe para 101: a passada sempre avança
    const got: number[] = [];
    await hub.subscribe((events) => got.push(...events.map((e) => e.seq)));
    const batch = await emitMany(db.pool('api_rw'), 150, { concurrency: 25 });
    await waitFor('150 eventos', async () => batch.every((e) => got.includes(e.seq)), {
      timeoutMs: 15_000,
    });
    await hub.stop();
  });
});
