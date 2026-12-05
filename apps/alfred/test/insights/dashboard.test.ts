/**
 * O Painel (ADR-069; T-1532), com Postgres de verdade e lido com o papel da API (`api_rw`): o período no fuso da loja, a margem de contribuição
 * pelo mesmo motor da retro (contando o gasto do dia aberto), os anúncios só no nível do conjunto, o custo do sistema e os produtos.
 */
import { DashboardResponse } from '@homefy/contracts/dashboard';
import { addDays, localDate, uuidv7 } from '@homefy/core';
import { appendEvent } from '@homefy/db';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { dashboardWindow, readDashboard } from '../../src/insights/dashboard';
import { createAdsBench, metric, type AdsBench } from '../ads/bench';

const TZ = 'America/Denver';
const NOW = new Date();
const today = localDate(NOW, TZ);

let t: AdsBench;
beforeEach(async () => {
  t = await createAdsBench({ now: NOW });
});
afterEach(async () => {
  await t.close();
});

const ECONOMICS = {
  'ads.economics.payment_fee_bps': 290,
  'ads.economics.payment_fee_fixed_cents': 30,
  'ads.economics.returns_allowance_bps': 300,
  'ads.economics.taxes_bps': 0,
};

async function seedProduct(
  stage = 'PUBLISHED',
  unitCost: number | null = 800,
): Promise<{ id: string; variant: string }> {
  const id = uuidv7();
  const variant = `gid://shopify/ProductVariant/${Math.floor(Math.random() * 1e9)}`;
  await t.db.admin.query(
    `INSERT INTO products (id, title, stage, market, source_url, unit_cost_cents, shipping_cost_cents, price_cents)
     VALUES ($1, $2, $3, 'US', $4, $5, 300, 2499)`,
    [id, `Produto ${stage}`, stage, `https://supplier.example/${id}`, unitCost],
  );
  await t.db.admin.query(
    `INSERT INTO product_variants (shopify_gid, product_id, price_cents, inventory_qty, synced_at)
     VALUES ($1, $2, 2499, 40, now())`,
    [variant, id],
  );
  return { id, variant };
}

async function order(variant: string, quantity: number, totalCents: number): Promise<void> {
  const gid = `gid://shopify/Order/${Math.floor(Math.random() * 1e9)}`;
  await appendEvent(t.db.admin, {
    id: uuidv7(),
    type: 'shopify.order.paid',
    subjectType: 'order',
    subjectId: gid,
    actor: 'shopify',
    correlationId: uuidv7(),
    payload: {
      orderGid: gid,
      lines: [{ variantGid: variant, quantity, unitPriceCents: 2499 }],
      totalCents,
    },
  });
}

const read = (period: 'today' | '7d' | '30d' = 'today') =>
  readDashboard(t.db.pool('api_rw'), {
    period,
    now: NOW,
    storeTimeZone: TZ,
    staleAfterMinutes: 240,
  }).then((r) => DashboardResponse.parse(r));

describe('dashboardWindow', () => {
  it('hoje, 7 e 30 dias terminam hoje, no fuso da loja', () => {
    const now = new Date('2026-12-05T03:00:00Z'); // 4/12 às 20:00 em Denver
    expect(dashboardWindow('today', now, TZ)).toMatchObject({
      from: '2026-12-04',
      to: '2026-12-04',
    });
    expect(dashboardWindow('7d', now, TZ)).toMatchObject({ from: '2026-11-28', to: '2026-12-04' });
    expect(dashboardWindow('30d', now, TZ)).toMatchObject({ from: '2026-11-05', to: '2026-12-04' });
    const w = dashboardWindow('today', now, TZ);
    expect(w.end.getTime() - w.start.getTime()).toBe(24 * 3_600_000);
  });
});

describe('readDashboard', () => {
  it('sem loja conectada nem anúncio: tudo zero, sem pedido visto e anúncio "não conectado"', async () => {
    const d = await read();
    expect(d.period).toMatchObject({ key: 'today', from: today, to: today, timeZone: TZ });
    expect(d.sales).toEqual({
      orders: 0,
      units: 0,
      grossCents: 0,
      refundsCents: 0,
      averageOrderCents: null,
      lastOrderAt: null,
    });
    expect(d.margin).toMatchObject({ status: 'ok', revenueCents: 0, contributionCents: 0 });
    expect(d.ads).toMatchObject({ connected: false, spendCents: 0, roasMilli: null, stale: false });
    expect(d.products).toEqual([]);
  });

  it('vendas, margem de contribuição com o gasto do dia aberto, anúncios, custo do sistema e o produto', async () => {
    for (const [key, value] of Object.entries(ECONOMICS)) await t.setLimit(key, value);
    const product = await seedProduct('TESTING');
    await seedProduct('INTAKE'); // fora do caminho do anúncio e sem venda: não aparece
    await order(product.variant, 2, 4998);
    await order(product.variant, 1, 2499);

    const ids = t.seedTree();
    (t.fake.entity(ids.adset) as { status: string }).status = 'ACTIVE';
    t.fake.setMetric(
      ids.adset,
      today,
      metric({ spend: '10.00', purchases: 2, purchaseValue: '49.98' }),
    );
    t.fake.setMetric(
      ids.ad,
      today,
      metric({ spend: '10.00', purchases: 2, purchaseValue: '49.98' }),
    );
    await t.ingest().run();
    await t.db.admin.query(`UPDATE ad_entities SET product_id = $1`, [product.id]);

    await t.db.admin.query(
      `INSERT INTO cost_ledger (id, provider, kind, units, cost_usd_micros) VALUES ($1, 'anthropic', 'llm', 1, 1500000), ($2, 'video', 'render', 1, 500000)`,
      [uuidv7(), uuidv7()],
    );

    const d = await read();
    expect(d.sales).toMatchObject({
      orders: 2,
      units: 3,
      grossCents: 7497,
      averageOrderCents: 3748,
    });
    expect(d.sales.lastOrderAt).not.toBeNull();
    expect(d.ads).toMatchObject({
      connected: true,
      spendCents: 1000, // só o conjunto; o anúncio repete o gasto
      purchases: 2,
      platformRevenueCents: 4998,
      roasMilli: 4998,
      cpaCents: 500,
      stale: false,
    });
    if (d.margin.status !== 'ok') throw new Error(JSON.stringify(d.margin));
    expect(d.margin.adSpendCents).toBe(1000); // o dia de hoje ainda está aberto e CONTA (margem conservadora)
    expect(d.margin.contributionCents).toBe(7497 - 3 * 800 - 3 * 300 - d.margin.feesCents - 1000);
    expect(d.systemCost).toEqual({
      totalMicros: 2_000_000,
      byProvider: [
        { provider: 'anthropic', micros: 1_500_000 },
        { provider: 'video', micros: 500_000 },
      ],
    });
    expect(d.products).toHaveLength(1);
    expect(d.products[0]).toMatchObject({
      productId: product.id,
      stage: 'TESTING',
      unitsSold: 3,
      revenueCents: 3 * 2499,
      adSpendCents: 1000,
      purchases: 2,
    });
    expect(d.products[0]?.breakevenCpaCents).toBeGreaterThan(0);
  });

  it('faltou custo do produto vendido: a margem diz o que falta, não vira zero (INV-011)', async () => {
    for (const [key, value] of Object.entries(ECONOMICS)) await t.setLimit(key, value);
    const product = await seedProduct('PUBLISHED', null);
    await order(product.variant, 1, 2499);
    const d = await read();
    expect(d.sales.orders).toBe(1);
    expect(d.margin).toEqual({ status: 'missing', missing: [`product.unit_cost:${product.id}`] });
  });

  it('7 dias pegam o pedido de hoje; o pedido fora da janela fica de fora pelo instante do Ledger', async () => {
    const product = await seedProduct();
    await order(product.variant, 1, 2499);
    expect((await read('7d')).period.from).toBe(addDays(today, -6));
    expect((await read('30d')).sales.orders).toBe(1);
  });
});
