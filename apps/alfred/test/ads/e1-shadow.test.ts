/**
 * O E1 em sombra com Postgres de verdade (M6; ADR-047 pontos 1 e 7; T-607): lê o que a ingestão gravou, calcula a margem pelo E2 e grava o que
 * FARIA como registro de sombra — sem executar nada, sem repetir, e dizendo qual parâmetro do dono falta quando a regra fica inativa.
 */
import { uuidv7 } from '@homefy/core';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { E1Shadow } from '../../src/ads/e1-shadow';
import { createAdsBench, INGEST_CONFIG, metric, type AdsBench } from './bench';

let t: AdsBench;
beforeEach(async () => {
  t = await createAdsBench({ now: new Date('2026-10-22T15:00:00Z') });
});
afterEach(async () => {
  await t.close();
});

/** O exemplo da skill budget-envelope: preço 29,90, custo 6,40, frete 3,00, taxa 2,9% + 0,30, reembolso 3% → margem 18,43. */
const ECONOMICS = {
  'ads.economics.payment_fee_bps': 290,
  'ads.economics.payment_fee_fixed_cents': 30,
  'ads.economics.returns_allowance_bps': 300,
  'ads.economics.taxes_bps': 0,
};
const RULES = {
  'ads.rule.kill_no_purchase_bps': 20_000,
  'ads.rule.kill_cpa_over_bps': 15_000,
  'ads.rule.kill_cpa_min_spend_bps': 30_000,
  'ads.rule.scale_candidate_cpa_bps': 8_000,
  'ads.rule.scale_candidate_min_purchases': 5,
  'ads.rule.scale_candidate_min_days': 3,
  'ads.rule.scale_step_bps': 2_000,
  'ads.rule.scale_min_hours_between_steps': 48,
  'ads.rule.tracking_divergence_max_bps': 2_500,
  'ads.daily_spend_cap_cents': 5_000,
};

async function setLimits(limits: Record<string, number>): Promise<void> {
  for (const [key, value] of Object.entries(limits)) await t.setLimit(key, value);
}

async function seedProduct(
  over: { stock?: number | null; unitCost?: number | null } = {},
): Promise<string> {
  const id = uuidv7();
  await t.db.admin.query(
    `INSERT INTO products (id, title, stage, market, source_url, unit_cost_cents, shipping_cost_cents, price_cents)
     VALUES ($1, 'Rack', 'PUBLISHED', 'US', $2, $3, 300, 2990)`,
    [id, `https://supplier.example/${id}`, over.unitCost === undefined ? 640 : over.unitCost],
  );
  if (over.stock !== null) {
    await t.db.admin.query(
      `INSERT INTO product_variants (shopify_gid, product_id, price_cents, inventory_qty, synced_at)
       VALUES ($1, $2, 2990, $3, now())`,
      [`gid://shopify/ProductVariant/${id}`, id, over.stock ?? 40],
    );
  }
  return id;
}

/** Uma árvore ATIVA na Meta falsa, ingerida, ligada ao produto. */
async function activeAdset(
  productId: string | null,
  days: { date: string; spend: string; purchases: number }[],
): Promise<void> {
  const ids = t.seedTree();
  (t.fake.entity(ids.adset) as { status: string }).status = 'ACTIVE';
  for (const d of days) {
    t.fake.setMetric(
      ids.adset,
      d.date,
      metric({
        spend: d.spend,
        purchases: d.purchases,
        purchaseValue: '0',
        impressions: 1000,
        clicks: 20,
      }),
    );
  }
  await t.ingest().run();
  if (productId !== null) {
    await t.db.admin.query(`UPDATE ad_entities SET product_id = $1 WHERE external_id = 's1'`, [
      productId,
    ]);
  }
}

const engine = () =>
  new E1Shadow({ pool: t.scheduler, config: INGEST_CONFIG, logger: t.log, clock: () => t.now });
const records = async () =>
  (
    await t.db.admin.query<{
      rule: string;
      action: string;
      from_state: string;
      to_state: string;
      summary: string;
      answer: string | null;
    }>(
      `SELECT rule, action, from_state, to_state, summary, answer FROM ad_shadow_proposals ORDER BY fired_at, rule`,
    )
  ).rows;

describe('E1 em sombra: o que faria, e só isso', () => {
  it('sem nenhum parâmetro do dono: nada dispara, o estado é LEARN e o relatório diz o que falta', async () => {
    const product = await seedProduct();
    await activeAdset(product, [{ date: '2026-10-20', spend: '99.00', purchases: 0 }]);
    const report = await engine().run();
    expect(report.evaluated).toBe(1);
    expect(report.recorded).toBe(0);
    expect(await records()).toEqual([]);
    const r = report.results[0]!;
    expect(r.state).toBe('LEARN');
    // a margem também não fecha: faltam as taxas do dono
    expect(r.inactive[0]).toEqual({
      rule: 'kill.no_purchase',
      missing: [
        'ads.economics.payment_fee_bps',
        'ads.economics.payment_fee_fixed_cents',
        'ads.economics.returns_allowance_bps',
        'ads.economics.taxes_bps',
      ],
    });
  });

  it('com a economia e a regra do dono: gasto sem compra → registro de sombra de PAUSAR, com os eventos e o estado KILL', async () => {
    const product = await seedProduct();
    await setLimits({ ...ECONOMICS, ...RULES });
    await activeAdset(product, [{ date: '2026-10-20', spend: '40.00', purchases: 0 }]); // limite: 2 × 18,43 = 36,86
    const report = await engine().run();
    expect(report.recorded).toBe(1);
    expect(await records()).toEqual([
      expect.objectContaining({
        rule: 'kill.no_purchase',
        action: 'pause',
        from_state: 'TEST',
        to_state: 'KILL',
        answer: null,
        summary: 'Pausaria o conjunto: US$ 40,00 gastos e nenhuma compra (limite US$ 36,86).',
      }),
    ]);
    const { rows } = await t.db.admin.query<{ e1_state: string }>(
      `SELECT e1_state FROM ad_entities WHERE external_id = 's1'`,
    );
    expect(rows[0]?.e1_state).toBe('KILL');
    expect((await t.events('ads.shadow.proposed')).map((e) => e.payload)).toMatchObject([
      { rule: 'kill.no_purchase', action: 'pause', toState: 'KILL' },
    ]);
    expect(await t.events('rule.fired')).toHaveLength(1);
    // NADA foi executado: a Meta falsa não recebeu nenhuma chamada de escrita
    expect(t.fake.calls.filter((c) => c.token === 'write')).toEqual([]);
    expect(await t.count('proposals')).toBe(0);
    expect(await t.count('actions')).toBe(0);
  });

  it('avaliar de novo não repete o registro, o evento nem o estado', async () => {
    const product = await seedProduct();
    await setLimits({ ...ECONOMICS, ...RULES });
    await activeAdset(product, [{ date: '2026-10-20', spend: '40.00', purchases: 0 }]);
    await engine().run();
    const again = await engine().run();
    expect(again.recorded).toBe(0);
    expect(await t.count('ad_shadow_proposals')).toBe(1);
    expect(await t.events('ads.shadow.proposed')).toHaveLength(1);
  });

  it('produto sem estoque com anúncio ativo: pausaria por estoque, sem precisar de limiar', async () => {
    const product = await seedProduct({ stock: 0 });
    await activeAdset(product, [{ date: '2026-10-20', spend: '5.00', purchases: 0 }]);
    await engine().run();
    expect(await records()).toEqual([
      expect.objectContaining({ rule: 'stock.paused', action: 'pause', to_state: 'PAUSED_STOCK' }),
    ]);
  });

  it('candidato a escalar: promove; mas sem pedidos da Shopify o rastreio é ilegível e NÃO propõe escalar (sem dado, sem escala)', async () => {
    const product = await seedProduct();
    await setLimits({ ...ECONOMICS, ...RULES });
    await activeAdset(product, [
      { date: '2026-10-18', spend: '28.00', purchases: 2 },
      { date: '2026-10-19', spend: '21.00', purchases: 1 },
      { date: '2026-10-20', spend: '21.00', purchases: 2 },
    ]);
    const report = await engine().run();
    expect((await records()).map((r) => r.rule)).toEqual(['learn.min_purchases']);
    expect(report.results[0]).toMatchObject({
      state: 'SCALE_CANDIDATE',
      held: ['tracking_unreadable'],
    });
  });

  it('com o rastreio lido e dentro do limite, propõe o passo de escala (e só ele a cada 48 h)', async () => {
    const product = await seedProduct();
    await setLimits({ ...ECONOMICS, ...RULES });
    await activeAdset(product, [
      { date: '2026-10-18', spend: '28.00', purchases: 2 },
      { date: '2026-10-19', spend: '21.00', purchases: 1 },
      { date: '2026-10-20', spend: '21.00', purchases: 2 },
    ]);
    const withTracking = new E1Shadow({
      pool: t.scheduler,
      config: INGEST_CONFIG,
      logger: t.log,
      clock: () => t.now,
      tracking: () => Promise.resolve(800),
    });
    await withTracking.run();
    expect((await records()).map((r) => r.rule).sort()).toEqual([
      'learn.min_purchases',
      'scale.step',
    ]);
    const step = (await records()).find((r) => r.rule === 'scale.step')!;
    expect(step.summary).toBe('Aumentaria a verba diária de US$ 15,00 para US$ 18,00 (+20%).');
    // 24 h depois: dentro da espera, nada novo
    t.now = new Date(t.now.getTime() + 24 * 3_600_000);
    await t.ingest().run();
    expect((await withTracking.run()).recorded).toBe(0);
  });

  it('conjunto pausado ou de conta não ingerível não é avaliado', async () => {
    const product = await seedProduct();
    await setLimits({ ...ECONOMICS, ...RULES });
    const ids = t.seedTree(); // pausados
    t.fake.setMetric(ids.adset, '2026-10-20', metric({ spend: '99.00', purchases: 0 }));
    await t.ingest().run();
    await t.db.admin.query(`UPDATE ad_entities SET product_id = $1 WHERE external_id = 's1'`, [
      product,
    ]);
    expect((await engine().run()).evaluated).toBe(0);
  });

  it('só o scheduler registra: a API não consegue forjar um registro de sombra', async () => {
    const product = await seedProduct();
    await activeAdset(product, [{ date: '2026-10-20', spend: '1.00', purchases: 0 }]);
    const { rows } = await t.db.admin.query<{ id: string }>(
      `SELECT id FROM ad_entities WHERE external_id = 's1'`,
    );
    await expect(
      t.db.pool('api_rw').query(
        `INSERT INTO ad_shadow_proposals (id, rule, action, entity_id, from_state, to_state, facts, summary, window_key)
         VALUES ($1, 'kill.no_purchase', 'pause', $2, 'TEST', 'KILL', '{}', 's', 'w')`,
        [uuidv7(), rows[0]!.id],
      ),
    ).rejects.toThrow();
  });
});
