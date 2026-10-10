/**
 * `Dispatcher.health()` (§17.4): o sinal de vida externo não pode dizer "vivo" enquanto o Ledger deixa de ser
 * despachado. Saudável = está rodando e uma varredura terminou há pouco.
 */
import { createTestDatabase, type TestDatabase } from '@homefy/db/testing';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { makeSubscriptions } from '../../src/ledger/subscriptions';
import { SUBSCRIBERS, createSinkQueues, sleep, startInstance } from '../helpers';

let db: TestDatabase;
beforeAll(async () => {
  db = await createTestDatabase();
  await createSinkQueues(db);
});
afterAll(async () => {
  await db.close();
});

const SUBSCRIPTIONS = makeSubscriptions({ 'shopify.product.updated': [SUBSCRIBERS.a] });

describe('Dispatcher.health', () => {
  it('depois de iniciar (com a varredura de recuperação feita) está saudável', async () => {
    const instance = await startInstance(db, 'saude-a', SUBSCRIPTIONS);
    try {
      expect(instance.dispatcher.health().healthy).toBe(false); // ainda não iniciou
      await instance.dispatcher.start();
      expect(instance.dispatcher.health()).toEqual({ healthy: true, reason: null });
    } finally {
      await instance.close();
    }
  });

  it('parado, não está saudável', async () => {
    const instance = await startInstance(db, 'saude-b', SUBSCRIPTIONS);
    await instance.dispatcher.start();
    await instance.dispatcher.stop();
    try {
      expect(instance.dispatcher.health()).toEqual({
        healthy: false,
        reason: 'o despachante está parado',
      });
    } finally {
      await instance.close();
    }
  });

  it('silêncio além do tolerado vira não saudável, com o tempo no motivo', async () => {
    const instance = await startInstance(db, 'saude-c', SUBSCRIPTIONS, { sweepMs: 60_000 });
    try {
      await instance.dispatcher.start();
      await sleep(30);
      const health = instance.dispatcher.health(10);
      expect(health.healthy).toBe(false);
      expect(health.reason).toMatch(/sem varredura do Ledger há \d+ s/);
    } finally {
      await instance.close();
    }
  });
});
