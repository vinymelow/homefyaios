/**
 * M6 · T-610 · A API da tela Anúncios (ADR-047 pontos 1, 10 e 12): os números do dia batem com o que a Meta FALSA devolveu (em centavos
 * inteiros, INV-010), a defasagem do dado aparece e o dado velho é marcado (INV-011), e o dono responde ao registro de sombra sem que
 * nada seja executado. Postgres 17 real, o mesmo `buildServer` de produção, a ingestão de verdade contra a Meta falsa em processo.
 */
import {
  AdsOverview,
  AdsProductDetail,
  ShadowListResponse,
  ShadowReport,
} from '@homefy/contracts/ads';
import { uuidv7 } from '@homefy/core';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { ACCOUNT, createAdsBench, metric, type AdsBench } from '../ads/bench';
import { CAPS, ECONOMICS } from '../ads/plan-support';
import { SoftwareAuthenticator } from '../auth/authenticator';
import { apiPost, get, registerFirstPasskey } from '../auth/flows';
import { createTestApp, type TestApp } from './app';

let bench: AdsBench;
let t: TestApp;
let cookie: string;
/** O relógio da API: 3 h depois da coleta (dentro do prazo de dado velho de 240 min). */
let apiNow = new Date('2026-10-21T18:00:00Z');
let productId: string;
let adsetEntity: string;
let shadowId: string;

beforeAll(async () => {
  bench = await createAdsBench(); // a coleta é "às 15:00Z" de 2026-10-21
  for (const [key, value] of Object.entries({ ...ECONOMICS, ...CAPS }))
    await bench.setLimit(key, value);

  productId = uuidv7();
  await bench.db.admin.query(
    `INSERT INTO products (id, title, stage, price_cents, unit_cost_cents, shipping_cost_cents)
     VALUES ($1, 'Escorredor de silicone', 'TESTING', 2990, 640, 300)`,
    [productId],
  );
  bench.seedTree();
  bench.fake.setMetric('s1', '2026-10-20', metric()); // US$ 27,65 gastos, 3 compras, US$ 89,70 de receita
  bench.fake.setMetric(
    's1',
    '2026-10-19',
    metric({ spend: '10.00', purchases: 1, purchaseValue: '29.90' }),
  );
  await bench.ingest([ACCOUNT]).run();
  await bench.db.admin.query(`UPDATE ad_entities SET product_id = $1`, [productId]);
  const adset = await bench.db.admin.query<{ id: string }>(
    `SELECT id FROM ad_entities WHERE external_id = 's1'`,
  );
  adsetEntity = adset.rows[0]!.id;
  // Um registro de sombra que o E1 gravou (só o scheduler grava; o administrador faz o papel dele aqui).
  shadowId = uuidv7();
  await bench.db.admin.query(
    `INSERT INTO ad_shadow_proposals (id, rule, action, entity_id, product_id, from_state, to_state, facts, summary, window_key)
     VALUES ($1, 'kill.no_purchase', 'pause', $2, $3, 'TEST', 'KILL', '{"spendCents":2765,"purchases":0}'::jsonb,
             'Pausaria o conjunto: US$ 27,65 gastos, 0 compras.', '2026-10-20')`,
    [shadowId, adsetEntity, productId],
  );

  t = await createTestApp({
    db: bench.db,
    extra: { clock: () => apiNow },
  });
  const phone = new SoftwareAuthenticator({
    rpId: t.config.webauthn.rpId,
    origin: t.config.jarvisOrigin,
  });
  cookie = (await registerFirstPasskey(t, phone)).cookie;
});
afterAll(async () => {
  await t.close();
  await bench.close();
});

const read = async <T>(url: string, parse: (v: unknown) => T): Promise<T> => {
  const res = await get(t, url, cookie);
  expect(res.statusCode).toBe(200);
  return parse(res.json());
};

describe('a visão geral', () => {
  it('exige sessão', async () => {
    expect((await get(t, '/api/ads/overview')).statusCode).toBe(401);
  });

  it('os números do produto batem com a Meta falsa, em centavos e milésimos inteiros', async () => {
    const overview = await read('/api/ads/overview', (v) => AdsOverview.parse(v));
    expect(overview.windowDays).toBe(7);
    const row = overview.products.find((p) => p.productId === productId)!;
    expect(row).toMatchObject({ title: 'Escorredor de silicone', adsets: 1, ads: 1, campaigns: 1 });
    // US$ 27,65 + US$ 10,00 = US$ 37,65; 4 compras; receita US$ 119,60.
    expect(row.metrics).toMatchObject({
      days: 2,
      lastDay: '2026-10-20',
      spendCents: 3765,
      purchases: 4,
      revenueCents: 11960,
      cpaCents: 942, // ⌈3765 ÷ 4⌉ = 942 (custo arredonda para cima)
      roasMilli: 3176, // ⌊11960 × 1000 ÷ 3765⌋
    });
    expect(row.breakevenCpaCents).toBe(1843); // a conta da skill: preço 29,90 − custo 6,40 − frete 3,00 − taxas
    expect(row.openShadow).toBe(1);
    expect(row.lastShadow).toMatchObject({
      rule: 'kill.no_purchase',
      action: 'pause',
      answer: null,
    });
    expect(overview.shadow).toEqual({ open: 1, answered: 0 });
  });

  it('a defasagem do dado aparece e o dado velho é marcado', async () => {
    const fresh = await read('/api/ads/overview', (v) => AdsOverview.parse(v));
    expect(fresh.accounts[0]).toMatchObject({
      externalId: ACCOUNT,
      ingestible: true,
      metricsAgeMinutes: 180, // 15:00 → 18:00
      stale: false,
    });
    apiNow = new Date('2026-10-21T20:00:00Z'); // 5 h depois: passou dos 240 minutos
    const old = await read('/api/ads/overview', (v) => AdsOverview.parse(v));
    expect(old.accounts[0]).toMatchObject({ metricsAgeMinutes: 300, stale: true });
    apiNow = new Date('2026-10-21T18:00:00Z');
  });
});

describe('o detalhe do produto', () => {
  it('traz a árvore campanha → conjunto → anúncio com os números de cada nível', async () => {
    const detail = await read(`/api/ads/products/${productId}`, (v) => AdsProductDetail.parse(v));
    expect(detail.entities.map((e) => [e.level, e.externalId, e.status])).toEqual([
      ['campaign', 'c1', 'paused'],
      ['adset', 's1', 'paused'],
      ['ad', 'a1', 'paused'],
    ]);
    const adset = detail.entities.find((e) => e.level === 'adset')!;
    expect(adset).toMatchObject({ dailyBudgetCents: 1500, parentExternalId: 'c1' });
    expect(adset.metrics.spendCents).toBe(3765);
    expect(detail.breakevenCpaCents).toBe(1843);
    expect(detail.missing).toEqual([]);
    expect(detail.shadow).toHaveLength(1);
  });

  it('produto inexistente é 404', async () => {
    const res = await get(t, `/api/ads/products/${uuidv7()}`, cookie);
    expect(res.statusCode).toBe(404);
  });
});

describe('o registro de sombra e o relatório de concordância', () => {
  it('lista o que o E1 TERIA feito; nada foi executado', async () => {
    const list = await read('/api/ads/shadow?open=1', (v) => ShadowListResponse.parse(v));
    expect(list.items).toHaveLength(1);
    expect(list.items[0]).toMatchObject({
      id: shadowId,
      summary: expect.stringContaining('Pausaria'),
    });
    expect(bench.fake.state().calls.filter((c) => c.token === 'write')).toHaveLength(0);
    const actions = await bench.db.admin.query('SELECT 1 FROM actions');
    expect(actions.rows).toHaveLength(0);
  });

  it('o relatório começa sem resposta e lista as regras inativas com a chave que as destrava', async () => {
    const report = await read('/api/ads/shadow/report', (v) => ShadowReport.parse(v));
    expect(report).toMatchObject({ totalFired: 1, answered: 0, agreementBps: null });
    expect(report.rows).toEqual([
      {
        rule: 'kill.no_purchase',
        fired: 1,
        agree: 0,
        disagree: 0,
        unanswered: 1,
        agreementBps: null,
      },
    ]);
    // Nenhum limiar do E1 foi definido: toda regra está inativa e o relatório diz qual chave falta (D-18).
    expect(report.inactive.map((r) => r.rule)).toContain('kill.no_purchase');
    expect(report.inactive.find((r) => r.rule === 'kill.no_purchase')?.missing).toEqual([
      'ads.rule.kill_no_purchase_bps',
    ]);
  });

  it('adiar mantém o registro aberto; concordar é definitivo, repetir é igual e mudar é 409', async () => {
    const answer = (value: string, key?: string) =>
      apiPost(t, `/api/ads/shadow/${shadowId}/answer`, { answer: value }, { cookie, key });

    expect((await answer('defer')).statusCode).toBe(200);
    expect(
      (await read('/api/ads/shadow?open=1', (v) => ShadowListResponse.parse(v))).items,
    ).toHaveLength(1);

    const agree = await answer('agree');
    expect(agree.statusCode).toBe(200);
    expect(agree.json()).toEqual({ id: shadowId, answer: 'agree' });
    expect((await answer('agree')).statusCode).toBe(200); // a mesma resposta não muda nada
    const changed = await answer('disagree');
    expect(changed.statusCode).toBe(409);
    expect((changed.json() as { code: string }).code).toBe('ads.shadow_answer_final');
    expect((await answer('talvez')).statusCode).toBe(400);

    const open = await read('/api/ads/shadow?open=1', (v) => ShadowListResponse.parse(v));
    expect(open.items).toHaveLength(0);
    const report = await read('/api/ads/shadow/report', (v) => ShadowReport.parse(v));
    expect(report).toMatchObject({ totalFired: 1, answered: 1, agreementBps: 10_000 });
    expect(report.rows[0]).toMatchObject({ agree: 1, disagree: 0, agreementBps: 10_000 });

    const events = await bench.events('ads.shadow.answered');
    expect(events.map((e) => e.payload.answer)).toEqual(['defer', 'agree']);
  });

  it('registro que não existe é 404', async () => {
    const res = await apiPost(
      t,
      `/api/ads/shadow/${uuidv7()}/answer`,
      { answer: 'agree' },
      { cookie },
    );
    expect(res.statusCode).toBe(404);
  });
});
