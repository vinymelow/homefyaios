/**
 * `POST /api/discovery/batch` (M5a, T-522c3; ADR-044 §2, G-158): o dono pede um lote AGORA. A API só ENFILEIRA (não tem a credencial
 * do WinningHunter, INV-001); o pedido é idempotente, exige sessão, o termo é dado (INV-004) e só um espera por vez (INV-011).
 */
import { DiscoveryBatchAccepted, DiscoveryLatestResponse } from '@homefy/contracts';
import { uuidv7 } from '@homefy/core';
import { installQueueSchema } from '@homefy/db';
import { createTestDatabase, type TestDatabase } from '@homefy/db/testing';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { DISCOVERY_QUEUES, DiscoveryJob } from '../../src/discovery/queues';
import { PgBossQueue } from '../../src/lib/queue';
import { SoftwareAuthenticator } from '../auth/authenticator';
import { apiPost, get, registerFirstPasskey } from '../auth/flows';
import { createTestApp, type TestApp } from './app';

let db: TestDatabase;
let queue: PgBossQueue;
let t: TestApp;
let cookie: string;
let off: TestApp;

const jobs = async (): Promise<{ data: unknown }[]> =>
  (
    await db.admin.query(`SELECT data FROM pgboss.job WHERE name = $1 ORDER BY created_on`, [
      DISCOVERY_QUEUES.batch,
    ])
  ).rows;

beforeAll(async () => {
  db = await createTestDatabase();
  await installQueueSchema(db.admin, {
    queues: [{ name: DISCOVERY_QUEUES.batch, policy: 'short' }],
  });
  queue = new PgBossQueue({ pool: db.pool('api_rw') });
  await queue.start();
  t = await createTestApp({ db, extra: { jobs: queue } });
  const phone = new SoftwareAuthenticator({
    rpId: t.config.webauthn.rpId,
    origin: t.config.jarvisOrigin,
  });
  cookie = (await registerFirstPasskey(t, phone)).cookie;
  off = await createTestApp({ db });
});
afterAll(async () => {
  await off.close();
  await t.close();
  await queue.stop();
  await db.close();
});

describe('POST /api/discovery/batch', () => {
  it('exige sessão', async () => {
    const res = await apiPost(t, '/api/discovery/batch', {});
    expect(res.statusCode).toBe(401);
    expect(await jobs()).toHaveLength(0);
  });

  it('enfileira UM pedido manual com o termo (dado), responde 202, e o job é o contrato do agents', async () => {
    const res = await apiPost(
      t,
      '/api/discovery/batch',
      { query: '  silicone colander  ' },
      { cookie },
    );
    expect(res.statusCode, res.body).toBe(202);
    const accepted = DiscoveryBatchAccepted.parse(res.json());
    expect(accepted.query).toBe('silicone colander');
    const [job] = await jobs();
    expect(DiscoveryJob.parse(job?.data)).toMatchObject({
      trigger: 'manual',
      requestId: accepted.requestId,
      query: 'silicone colander',
    });
  });

  it('com um pedido já esperando, o segundo é recusado (409): custo não empilha', async () => {
    const res = await apiPost(t, '/api/discovery/batch', {}, { cookie });
    expect(res.statusCode, res.body).toBe(409);
    expect(res.json()).toMatchObject({ code: 'discovery.batch_pending' });
    expect(await jobs()).toHaveLength(1);
  });

  it('a mesma Idempotency-Key repete a resposta sem enfileirar de novo', async () => {
    await db.admin.query(`DELETE FROM pgboss.job WHERE name = $1`, [DISCOVERY_QUEUES.batch]);
    const key = 'discovery-key-0001';
    const first = await apiPost(t, '/api/discovery/batch', {}, { cookie, key });
    const again = await apiPost(t, '/api/discovery/batch', {}, { cookie, key });
    expect(first.statusCode).toBe(202);
    expect(again.statusCode).toBe(202);
    expect(again.json()).toEqual(first.json());
    expect(await jobs()).toHaveLength(1);
  });

  it('campo a mais e termo grande demais são recusados', async () => {
    expect((await apiPost(t, '/api/discovery/batch', { outro: 1 }, { cookie })).statusCode).toBe(
      400,
    );
    expect(
      (await apiPost(t, '/api/discovery/batch', { query: 'x'.repeat(201) }, { cookie })).statusCode,
    ).toBe(400);
  });

  it('sem a fila neste processo, a descoberta não está ligada (503)', async () => {
    const phone = new SoftwareAuthenticator({
      rpId: off.config.webauthn.rpId,
      origin: off.config.jarvisOrigin,
    });
    void phone;
    const res = await apiPost(off, '/api/discovery/batch', {}, { cookie });
    expect(res.statusCode).toBe(503);
  });
});

describe('GET /api/discovery/batches/latest', () => {
  it('exige sessão e, sem lote, devolve `view: null`', async () => {
    expect((await get(t, '/api/discovery/batches/latest')).statusCode).toBe(401);
    const res = await get(t, '/api/discovery/batches/latest', cookie);
    expect(res.statusCode).toBe(200);
    expect(DiscoveryLatestResponse.parse(res.json())).toEqual({ view: null });
  });

  it('devolve o lote mais recente com os candidatos na ordem do dono: recomendados por nota, depois os que esperam, depois os fora', async () => {
    const batchId = uuidv7();
    await db.admin.query(
      `INSERT INTO discovery_batches (id, source, trigger_kind, status, closed_at, target, found, recommended, short_reason, correlation_id)
       VALUES ($1, 'winninghunter', 'weekly', 'closed', now(), 10, 4, 2, 'crédito do plano acabou', $2)`,
      [batchId, uuidv7()],
    );
    const evidence = JSON.stringify({
      ad: {
        platform: 'shopify',
        profile: null,
        creativeKind: 'unknown',
        summary: 's',
        landingUrl: null,
        daysRunning: 30,
      },
      offer: { text: 'o', priceCents: 2990 },
      page: {
        hasVideo: false,
        imageCount: 0,
        structure: [],
        triggers: [],
        hasReviews: false,
        reviewCount: null,
        hasUpsell: false,
        hasCrossSell: false,
        copySnapshot: '',
      },
      confidence: 'low',
      limitations: [],
    });
    const add = (title: string, status: string, score: number | null): Promise<unknown> =>
      db.admin.query(
        `INSERT INTO discovery_candidates (id, batch_id, source, source_urls, retrieved_at, title, evidence, score, status, reason)
         VALUES ($1, $2, 'winninghunter', ARRAY['https://x.example/'||$3], now(), $3, $4::jsonb, $5, $6, 'r')`,
        [uuidv7(), batchId, title, evidence, score, status],
      );
    await add('fora', 'dismissed', 20);
    await add('espera', 'needs_data', null);
    await add('b-70', 'recommended', 70);
    await add('a-90', 'recommended', 90);
    const res = await get(t, '/api/discovery/batches/latest', cookie);
    const { view } = DiscoveryLatestResponse.parse(res.json());
    expect(view?.batch).toMatchObject({
      id: batchId,
      trigger: 'weekly',
      status: 'closed',
      recommended: 2,
      shortReason: 'crédito do plano acabou',
    });
    expect(view?.candidates.map((c) => c.title)).toEqual(['a-90', 'b-70', 'espera', 'fora']);
  });
});
