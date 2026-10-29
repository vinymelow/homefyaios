/**
 * O motor da regra teste→escala com Postgres de verdade (M12; ADR-055 §5; T-1210): lê os produtos em teste e os parâmetros do corte, decide e
 * ESCREVE o estágio, os eventos e o cartão. Prova, com dados reais:
 *   - parâmetros vazios → nenhum veredicto; abre UM cartão "Defina o corte" por produto (idempotente) e marca TESTING;
 *   - parâmetros definidos + janela passada + dado → o veredicto certo (candidato → LEARN; reprovado → KILLED) e o evento no Ledger;
 *   - janela passada mas sem dia fechado com gasto → KEEP_TESTING, sem veredicto, segue em TESTING.
 * NUNCA gasta nem toca anúncio (INV-001, INV-006): só muda o estágio do produto e abre cartões.
 */
import { uuidv7 } from '@homefy/core';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { TestScaleEngine } from '../../src/ads/test-scale';
import { createAdsBench, metric, type AdsBench } from './bench';

let t: AdsBench;
beforeEach(async () => {
  t = await createAdsBench({ now: new Date('2026-10-22T15:00:00Z') });
});
afterEach(async () => {
  await t.close();
});

async function seedProduct(stage = 'AD_TEST_READY'): Promise<string> {
  const id = uuidv7();
  await t.db.admin.query(
    `INSERT INTO products (id, title, stage, market, source_url, unit_cost_cents, shipping_cost_cents, price_cents)
     VALUES ($1, 'Rack de teste', $2::product_stage, 'US', $3, 640, 300, 2990)`,
    [id, stage, `https://supplier.example/${id}`],
  );
  return id;
}

/** Um conjunto ativo na Meta falsa, ingerido e ligado ao produto, com os dias dados (fechados, pois `now` é posterior). */
async function activeAdset(
  productId: string,
  days: { date: string; spend: string; purchases: number; purchaseValue?: string }[],
): Promise<void> {
  const ids = t.seedTree(undefined, `${productId.slice(0, 6)}-`);
  (t.fake.entity(ids.adset) as { status: string }).status = 'ACTIVE';
  for (const d of days) {
    t.fake.setMetric(
      ids.adset,
      d.date,
      metric({
        spend: d.spend,
        purchases: d.purchases,
        purchaseValue: d.purchaseValue ?? '0',
        impressions: 1000,
        clicks: 20,
      }),
    );
  }
  await t.ingest().run();
  await t.db.admin.query(`UPDATE ad_entities SET product_id = $1 WHERE external_id = $2`, [
    productId,
    ids.adset,
  ]);
}

const engine = () => new TestScaleEngine({ pool: t.scheduler, cardTtlHours: 72, logger: t.log });

const stageOf = async (id: string): Promise<string> => {
  const { rows } = await t.db.admin.query<{ stage: string }>(
    `SELECT stage::text AS stage FROM products WHERE id = $1`,
    [id],
  );
  return rows[0]!.stage;
};

const cutoffCards = async (): Promise<number> =>
  t.count(`proposals WHERE action_type = 'product.define_test_cutoff'`);

const verdictEvents = async (): Promise<
  { subject_id: string; payload: Record<string, unknown> }[]
> => (await t.events('rule.fired')).filter((e) => e.subject_id === 'test.scale');

async function setCutoff(metricValue: 0 | 1, value: number, windowDays = 3): Promise<void> {
  await t.setLimit('ads.test_window_days', windowDays);
  await t.setLimit('ads.test_daily_budget_cents', 5_000);
  await t.setLimit('ads.test_cutoff_metric', metricValue);
  await t.setLimit('ads.test_cutoff_value', value);
}

const FIVE_DAYS = [
  { date: '2026-10-16', spend: '10.00', purchases: 1, purchaseValue: '30.00' },
  { date: '2026-10-17', spend: '10.00', purchases: 1, purchaseValue: '30.00' },
  { date: '2026-10-18', spend: '10.00', purchases: 1, purchaseValue: '30.00' },
  { date: '2026-10-19', spend: '10.00', purchases: 1, purchaseValue: '30.00' },
  { date: '2026-10-20', spend: '10.00', purchases: 1, purchaseValue: '30.00' },
];

describe('motor teste→escala: decide e escreve, sem gastar', () => {
  it('parâmetros vazios: nenhum veredicto, abre UM cartão por produto e marca TESTING', async () => {
    const product = await seedProduct();
    await activeAdset(product, FIVE_DAYS);

    const report = await engine().run();
    expect(report.evaluated).toBe(1);
    expect(report.verdicts[0]).toMatchObject({ verdict: 'NONE', reason: 'params_missing' });
    expect(await verdictEvents()).toEqual([]);
    expect(await cutoffCards()).toBe(1);
    expect(await stageOf(product)).toBe('TESTING');

    // o cartão traz os números medidos
    const { rows } = await t.db.admin.query<{ payload: Record<string, unknown> }>(
      `SELECT payload FROM proposals WHERE action_type = 'product.define_test_cutoff'`,
    );
    expect(rows[0]!.payload).toMatchObject({
      spendCents: 5_000,
      purchases: 5,
      cpaCents: 1_000,
      roasMilli: 3_000,
      daysInTest: 5,
    });

    // repetir a passada NÃO abre outro cartão (idempotente)
    await engine().run();
    expect(await cutoffCards()).toBe(1);
  });

  it('corte por CPA definido, janela passada, dado: SCALE_CANDIDATE → LEARN, com o evento no Ledger', async () => {
    const product = await seedProduct();
    await activeAdset(product, FIVE_DAYS); // CPA 10,00; ROAS 3,0×
    await setCutoff(0, 1_000); // CPA alvo 10,00

    const report = await engine().run();
    expect(report.verdicts[0]).toMatchObject({ verdict: 'SCALE_CANDIDATE' });
    expect(await stageOf(product)).toBe('LEARN');
    expect(await cutoffCards()).toBe(0); // corte definido: nenhum cartão
    const events = await verdictEvents();
    expect(events).toHaveLength(1);
    expect(events[0]!.payload).toMatchObject({
      rule: 'test.scale',
      entity: product,
      facts: expect.objectContaining({ verdict: 'SCALE_CANDIDATE' }),
    });
  });

  it('corte por ROAS abaixo: PAUSE_AND_NEXT → KILLED, propõe o próximo candidato da descoberta', async () => {
    const product = await seedProduct();
    await activeAdset(product, FIVE_DAYS); // ROAS 3,0×
    await setCutoff(1, 4_000); // ROAS mínimo 4,0×: reprova
    // um candidato recomendado na porta 1 (o próximo a testar)
    const batchId = uuidv7();
    const candidateId = uuidv7();
    await t.db.admin.query(
      `INSERT INTO discovery_batches (id, source, trigger_kind, target, status, opened_at, correlation_id)
       VALUES ($1, 'winninghunter', 'weekly', 10, 'open', now(), $2)`,
      [batchId, uuidv7()],
    );
    await t.db.admin.query(
      `INSERT INTO discovery_candidates (id, batch_id, source, source_urls, retrieved_at, title, evidence, status, reason, score)
       VALUES ($1, $2, 'winninghunter', ARRAY['https://x.example/p'], now(), 'Próximo produto', '{}'::jsonb, 'recommended', 'bom candidato', 82)`,
      [candidateId, batchId],
    );

    const report = await engine().run();
    expect(report.verdicts[0]).toMatchObject({ verdict: 'PAUSE_AND_NEXT' });
    expect(await stageOf(product)).toBe('KILLED');
    const next = (await t.events('rule.fired')).filter(
      (e) => e.subject_id === 'test.next_candidate',
    );
    expect(next).toHaveLength(1);
    expect(next[0]!.payload).toMatchObject({ entity: candidateId });
  });

  it('janela passada mas sem dia fechado com gasto: KEEP_TESTING, sem veredicto, segue em TESTING', async () => {
    const product = await seedProduct();
    await activeAdset(product, [
      { date: '2026-10-18', spend: '0.00', purchases: 0 },
      { date: '2026-10-19', spend: '0.00', purchases: 0 },
      { date: '2026-10-20', spend: '0.00', purchases: 0 },
    ]);
    await setCutoff(0, 1_000);

    const report = await engine().run();
    expect(report.verdicts[0]).toMatchObject({
      verdict: 'KEEP_TESTING',
      reason: 'insufficient_data',
    });
    expect(await verdictEvents()).toEqual([]);
    expect(await cutoffCards()).toBe(0);
    expect(await stageOf(product)).toBe('TESTING');
  });
});
