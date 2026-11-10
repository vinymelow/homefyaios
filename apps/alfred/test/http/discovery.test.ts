/**
 * `POST /api/discovery/batch` (M5a, T-522c3; ADR-044 §2, G-158): o dono pede um lote AGORA. A API só ENFILEIRA (não tem a credencial
 * do WinningHunter, INV-001); o pedido é idempotente, exige sessão, o termo é dado (INV-004) e só um espera por vez (INV-011).
 */
import {
  DiscoveryBatchAccepted,
  DiscoveryLatestResponse,
  DiscoverySelectResponse,
} from '@homefy/contracts';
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

  it('com o Research (A11): os melhores primeiro pela nota dele, o resumo de cada candidato e o descartado com o motivo (ADR-057)', async () => {
    const batchId = uuidv7();
    await db.admin.query(
      `INSERT INTO discovery_batches (id, source, trigger_kind, status, closed_at, target, found, recommended, correlation_id)
       VALUES ($1, 'winninghunter', 'manual', 'closed', now(), 10, 5, 0, $2)`,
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
      offer: { text: 'o', priceCents: 4900 },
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
    const record = (decision: string, score: number | null, knockouts: string[] = []) => ({
      source: score === null ? 'triage' : 'gates',
      score,
      decision,
      problem: score === null ? null : 'Os potes somem no fundo da geladeira.',
      gapHypotheses:
        score === null
          ? []
          : [
              {
                person: 'Quem mora em apartamento pequeno',
                moment: 'No dia da feira',
                evidence: '0 de 6 anúncios',
              },
            ],
      knockouts,
      openQuestions: score === null ? [] : ['Cotação do fornecedor: dono'],
      gates: null,
      economics: null,
      model: null,
      diverged: false,
      candidateId: null,
      taskId: 'tarefa',
      contractVersion: '1.0.0',
    });
    const add = (
      title: string,
      status: string,
      research: ReturnType<typeof record> | null,
    ): Promise<unknown> =>
      db.admin.query(
        `INSERT INTO discovery_candidates
           (id, batch_id, source, source_urls, retrieved_at, title, evidence, score, status, reason, research, research_score, research_decision)
         VALUES ($1, $2, 'winninghunter', ARRAY['https://y.example/'||$3], now(), $3, $4::jsonb, NULL, $5, 'r', $6::jsonb, $7, $8)`,
        [
          uuidv7(),
          batchId,
          title,
          evidence,
          status,
          research ? JSON.stringify(research) : null,
          research?.score ?? null,
          research?.decision ?? null,
        ],
      );
    // Todos esperam o custo (o caso de hoje): quem ordena é o Research.
    await add('sem-research', 'needs_data', null);
    await add('investigar-76', 'needs_data', record('INVESTIGATE', 76));
    await add('parou', 'dismissed', record('STOP', null, ['Triagem: só um anunciante ativo']));
    await add('investigar-92', 'needs_data', record('INVESTIGATE', 92));
    await add('vale-testar-80', 'needs_data', record('PROCEED', 80));

    const { view } = DiscoveryLatestResponse.parse(
      (await get(t, '/api/discovery/batches/latest', cookie)).json(),
    );
    expect(view?.batch.id).toBe(batchId);
    expect(view?.candidates.map((c) => c.title)).toEqual([
      'vale-testar-80',
      'investigar-92',
      'investigar-76',
      'sem-research',
      'parou',
    ]);
    const byTitle = Object.fromEntries((view?.candidates ?? []).map((c) => [c.title, c]));
    expect(byTitle['investigar-92']?.research).toEqual({
      score: 92,
      decision: 'INVESTIGATE',
      problem: 'Os potes somem no fundo da geladeira.',
      gapHypotheses: [
        {
          person: 'Quem mora em apartamento pequeno',
          moment: 'No dia da feira',
          evidence: '0 de 6 anúncios',
        },
      ],
      knockouts: [],
      openQuestions: ['Cotação do fornecedor: dono'],
    });
    expect(byTitle['parou']?.research).toMatchObject({
      score: null,
      decision: 'STOP',
      knockouts: ['Triagem: só um anunciante ativo'],
    });
    expect(byTitle['sem-research']?.research).toBeNull();
  });
});

describe('POST /api/discovery/candidates/select (a porta 1, G-161)', () => {
  const EVIDENCE = JSON.stringify({
    ad: {
      platform: 'facebook',
      profile: null,
      creativeKind: 'video',
      summary: 's',
      landingUrl: null,
      daysRunning: 60,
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
  let batchId: string;
  const candidate = async (title: string, status: string, urls?: string[]): Promise<string> => {
    const id = uuidv7();
    await db.admin.query(
      `INSERT INTO discovery_candidates (id, batch_id, source, source_urls, retrieved_at, title, evidence, score, status, reason)
       VALUES ($1, $2, 'winninghunter', $3, '2026-10-25T09:00:00Z', $4, $5::jsonb, $6, $7, 'r')`,
      [
        id,
        batchId,
        urls ?? [
          `https://shop.example/products/${id}`,
          'https://www.facebook.com/ads/library/?id=1',
        ],
        title,
        EVIDENCE,
        status === 'needs_data' ? null : 80,
        status,
      ],
    );
    return id;
  };
  const select = (items: unknown[], key?: string) =>
    apiPost(t, '/api/discovery/candidates/select', { items }, { cookie, ...(key ? { key } : {}) });

  beforeAll(async () => {
    batchId = uuidv7();
    await db.admin.query(
      `INSERT INTO discovery_batches (id, source, trigger_kind, status, closed_at, target, found, recommended, correlation_id)
       VALUES ($1, 'winninghunter', 'manual', 'closed', now(), 10, 3, 1, $2)`,
      [batchId, uuidv7()],
    );
  });

  it('exige sessão', async () => {
    const res = await apiPost(t, '/api/discovery/candidates/select', {
      items: [{ candidateId: uuidv7(), unitCostCents: null }],
    });
    expect(res.statusCode).toBe(401);
  });

  it('escolher um candidato cria o produto, dá a partida no fluxo (modo descoberta) e grava a escolha no Ledger', async () => {
    const id = await candidate('Fridge Rack Pro', 'recommended');
    const res = await select([{ candidateId: id, unitCostCents: 610 }]);
    expect(res.statusCode, res.body).toBe(201);
    const { items } = DiscoverySelectResponse.parse(res.json());
    expect(items).toHaveLength(1);
    const productId = items[0]?.productId as string;

    const product = (
      await db.admin.query(
        `SELECT title, stage, source_url, unit_cost_cents, market FROM products WHERE id = $1`,
        [productId],
      )
    ).rows[0];
    expect(product).toMatchObject({
      title: 'Fridge Rack Pro',
      stage: 'SUBMITTED',
      unit_cost_cents: 610,
      market: 'US',
    });
    expect(product.source_url).toContain('shop.example/products/');

    const events = (
      await db.admin.query(
        `SELECT type, actor, subject_type, payload FROM events
          WHERE (subject_id = $1 AND type = 'product.submitted')
             OR (payload ->> 'candidateId' = $2 AND type = 'discovery.candidate.selected')
          ORDER BY seq`,
        [productId, id],
      )
    ).rows;
    expect(events.map((e) => [e.type, e.actor, e.subject_type])).toEqual([
      ['product.submitted', 'operator', 'product'],
      ['discovery.candidate.selected', 'operator', 'discovery_batch'],
    ]);
    expect(events[0].payload).toMatchObject({
      sourceMode: 'proactive_discovery',
      unitCostCents: 610,
      discovery: { source: 'winninghunter' },
    });
    expect(events[0].payload.discovery.sourceUrls).toHaveLength(2);
    expect(events[1].payload).toMatchObject({ candidateId: id, productId, unitCostCents: 610 });

    // a tela passa a mostrar qual produto nasceu do candidato
    const latest = DiscoveryLatestResponse.parse(
      (await get(t, '/api/discovery/batches/latest', cookie)).json(),
    );
    expect(latest.view?.candidates.find((c) => c.id === id)?.productId).toBe(productId);
  });

  it('sem custo o produto nasce sem custo (o A1 devolverá NEEDS_DATA); um candidato que espera dado também se escolhe', async () => {
    const id = await candidate('Falta custo', 'needs_data');
    const res = await select([{ candidateId: id, unitCostCents: null }]);
    expect(res.statusCode, res.body).toBe(201);
    const productId = DiscoverySelectResponse.parse(res.json()).items[0]?.productId;
    const row = (
      await db.admin.query(`SELECT unit_cost_cents FROM products WHERE id = $1`, [productId])
    ).rows[0];
    expect(row.unit_cost_cents).toBeNull();
  });

  it('escolher de novo o mesmo candidato é 409 e não cria um segundo produto', async () => {
    const id = await candidate('Uma vez só', 'recommended');
    expect((await select([{ candidateId: id, unitCostCents: null }])).statusCode).toBe(201);
    const again = await select([{ candidateId: id, unitCostCents: null }]);
    expect(again.statusCode).toBe(409);
    expect(again.json()).toMatchObject({ code: 'discovery.already_selected' });
    expect(
      (await db.admin.query(`SELECT count(*)::int AS n FROM products WHERE title = 'Uma vez só'`))
        .rows[0].n,
    ).toBe(1);
  });

  it('descartado, inexistente e sem link válido são recusados com o motivo', async () => {
    const dismissed = await candidate('Descartado', 'dismissed');
    const r1 = await select([{ candidateId: dismissed, unitCostCents: null }]);
    expect(r1.statusCode).toBe(409);
    expect(r1.json()).toMatchObject({ code: 'discovery.candidate_dismissed' });

    const r2 = await select([{ candidateId: uuidv7(), unitCostCents: null }]);
    expect(r2.statusCode).toBe(404);
    expect(r2.json()).toMatchObject({ code: 'discovery.candidate_not_found' });

    const bad = await candidate('Sem link', 'recommended', ['javascript:alert(1)']);
    const r3 = await select([{ candidateId: bad, unitCostCents: null }]);
    expect(r3.statusCode).toBe(409);
    expect(r3.json()).toMatchObject({ code: 'discovery.no_link' });
  });

  it('tudo ou nada: se um dos escolhidos é recusado, nenhum produto nasce', async () => {
    const good = await candidate('Bom do lote', 'recommended');
    const dismissed = await candidate('Ruim do lote', 'dismissed');
    const res = await select([
      { candidateId: good, unitCostCents: 500 },
      { candidateId: dismissed, unitCostCents: 500 },
    ]);
    expect(res.statusCode).toBe(409);
    expect(
      (await db.admin.query(`SELECT count(*)::int AS n FROM products WHERE title = 'Bom do lote'`))
        .rows[0].n,
    ).toBe(0);
    expect(
      (
        await db.admin.query(
          `SELECT count(*)::int AS n FROM discovery_selections WHERE candidate_id = $1`,
          [good],
        )
      ).rows[0].n,
    ).toBe(0);
  });

  it('o mesmo link já em andamento não abre um segundo fluxo (INV-011: custo não empilha)', async () => {
    const link = 'https://shop.example/products/mesmo-link';
    const a = await candidate('Primeiro', 'recommended', [link]);
    const b = await candidate('Segundo', 'recommended', [link]);
    expect((await select([{ candidateId: a, unitCostCents: null }])).statusCode).toBe(201);
    const res = await select([{ candidateId: b, unitCostCents: null }]);
    expect(res.statusCode).toBe(409);
    expect(res.json()).toMatchObject({ code: 'product.already_in_progress' });
  });

  it('a mesma Idempotency-Key repete a resposta; corpo fora do contrato é 400', async () => {
    const id = await candidate('Com chave', 'recommended');
    const key = 'select-key-0001';
    const first = await select([{ candidateId: id, unitCostCents: 100 }], key);
    const again = await select([{ candidateId: id, unitCostCents: 100 }], key);
    expect(first.statusCode).toBe(201);
    expect(again.statusCode).toBe(201);
    expect(again.json()).toEqual(first.json());
    expect((await select([])).statusCode).toBe(400);
    expect((await select([{ candidateId: id, unitCostCents: 1.5 }])).statusCode).toBe(400);
  });
});
