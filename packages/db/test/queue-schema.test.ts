/**
 * O migrador cria as filas (DDL que nenhum papel de aplicação tem) e fixa a política de tentativas de cada uma.
 * Reaplicar é seguro, e mudar a política no código muda a fila existente: código e banco não divergem.
 */
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { installQueueSchema } from '../src/queue-schema';
import { createTestDatabase, type TestDatabase } from '../src/testing/harness';

let db: TestDatabase;
beforeAll(async () => {
  db = await createTestDatabase();
});
afterAll(async () => {
  await db.close();
});

interface QueueRow {
  name: string;
  policy: string;
  retry_limit: number;
  retry_delay: number;
  retry_backoff: boolean;
  expire_seconds: number;
}

const read = async (...names: string[]): Promise<Record<string, QueueRow>> => {
  const { rows } = await db.admin.query<QueueRow>(
    `SELECT name, policy, retry_limit, retry_delay, retry_backoff, expire_seconds
       FROM pgboss.queue WHERE name = ANY($1) ORDER BY name`,
    [names],
  );
  return Object.fromEntries(rows.map((r) => [r.name, r]));
};

describe('installQueueSchema', () => {
  it('cria a fila só pelo nome, com a política padrão do pg-boss', async () => {
    await installQueueSchema(db.admin, { queues: ['qs.plain'] });
    const rows = await read('qs.plain');
    expect(rows['qs.plain']).toMatchObject({
      retry_limit: 2,
      retry_delay: 0,
      retry_backoff: false,
    });
  });

  it('cria a fila com a política pedida', async () => {
    await installQueueSchema(db.admin, {
      queues: [
        {
          name: 'qs.policy',
          retryLimit: 5,
          retryDelaySeconds: 60,
          retryBackoff: true,
          expireInSeconds: 1200,
        },
      ],
    });
    expect((await read('qs.policy'))['qs.policy']).toMatchObject({
      retry_limit: 5,
      retry_delay: 60,
      retry_backoff: true,
      expire_seconds: 1200,
    });
  });

  it('a política de enfileiramento vale na criação: "short" aceita só um job esperando', async () => {
    await installQueueSchema(db.admin, {
      queues: [{ name: 'qs.short', policy: 'short' }, 'qs.std'],
    });
    const rows = await read('qs.short', 'qs.std');
    expect(rows['qs.short']?.policy).toBe('short');
    expect(rows['qs.std']?.policy).toBe('standard');
    // Reaplicar não tenta mudar a política (o pg-boss não permite): é inofensivo.
    await installQueueSchema(db.admin, {
      queues: [{ name: 'qs.short', policy: 'short', retryLimit: 3 }],
    });
    expect((await read('qs.short'))['qs.short']).toMatchObject({ policy: 'short', retry_limit: 3 });
  });

  it('reaplicar com outra política muda a fila que já existe, e repetir é inofensivo', async () => {
    const spec = { name: 'qs.change', retryLimit: 1, retryDelaySeconds: 10 };
    await installQueueSchema(db.admin, { queues: [spec] });
    await installQueueSchema(db.admin, { queues: [spec] });
    expect((await read('qs.change'))['qs.change']).toMatchObject({
      retry_limit: 1,
      retry_delay: 10,
    });

    await installQueueSchema(db.admin, {
      queues: [{ ...spec, retryLimit: 7, retryBackoff: true }],
    });
    expect((await read('qs.change'))['qs.change']).toMatchObject({
      retry_limit: 7,
      retry_delay: 10,
      retry_backoff: true,
    });
  });
});
