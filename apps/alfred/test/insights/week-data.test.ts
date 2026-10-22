/**
 * Os números da semana vindos do banco (T-711; G-177), com Postgres de verdade: pedidos e reembolsos do Ledger, custo do produto, taxas do
 * dono e gasto dos dias fechados (só o nível do conjunto, para não contar o anúncio duas vezes).
 */
import { addDays, dayBoundsUtc, localDate, uuidv7 } from '@homefy/core';
import { appendEvent } from '@homefy/db';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { readWeekMargin, retroWindow } from '../../src/insights/week-data';
import { createAdsBench, metric, type AdsBench } from '../ads/bench';

const TZ = 'America/Denver';
/**
 * Os eventos do teste nascem com o relógio do banco (agora), então a janela precisa CONTER hoje: "agora" do motor é a segunda-feira ao meio-dia
 * que vem depois da semana (de segunda a domingo) em que hoje cai.
 */
const today = localDate(new Date(), TZ);
const daysToNextMonday = (8 - new Date(`${today}T12:00:00Z`).getUTCDay()) % 7 || 7;
const NOW = new Date(
  dayBoundsUtc(addDays(today, daysToNextMonday), TZ).start.getTime() + 12 * 3_600_000,
);
const window = retroWindow(NOW, TZ);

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
  unitCost: number | null = 800,
): Promise<{ id: string; variant: string }> {
  const id = uuidv7();
  const variant = `gid://shopify/ProductVariant/${Math.floor(Math.random() * 1e9)}`;
  await t.db.admin.query(
    `INSERT INTO products (id, title, stage, market, source_url, unit_cost_cents, shipping_cost_cents, price_cents)
     VALUES ($1, 'Rack', 'PUBLISHED', 'US', $2, $3, 300, 2499)`,
    [id, `https://supplier.example/${id}`, unitCost],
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

async function spendDays(): Promise<void> {
  const ids = t.seedTree();
  (t.fake.entity(ids.adset) as { status: string }).status = 'ACTIVE';
  // A ingestão de teste olha 7 dias para trás: o primeiro dia da janela fica de fora, e o gasto esperado são os 6 dias seguintes.
  for (let i = 1; i < 7; i += 1) {
    const day = addDays(window.from, i);
    t.fake.setMetric(
      ids.adset,
      day,
      metric({ spend: '10.00', purchases: 1, purchaseValue: '24.99' }),
    );
    t.fake.setMetric(ids.ad, day, metric({ spend: '10.00', purchases: 1, purchaseValue: '24.99' }));
  }
  await t.ingest().run();
}

describe('retroWindow', () => {
  it('é a última semana de segunda a domingo que já terminou no fuso da loja; a anterior vem logo antes', () => {
    const monday = retroWindow(new Date('2026-10-26T15:00:00Z'), TZ); // segunda 09:00 em Denver
    expect(monday).toMatchObject({
      from: '2026-10-19',
      to: '2026-10-25',
      windowKey: 'week-ending-2026-10-25',
    });
    expect(monday.end.getTime() - monday.start.getTime()).toBe(7 * 24 * 3_600_000); // 19 a 25/10 não tem mudança de horário
    expect(localDate(monday.start, TZ)).toBe('2026-10-19');
    expect(retroWindow(new Date('2026-10-26T15:00:00Z'), TZ, 1).to).toBe('2026-10-18');
    // quarta-feira: ainda é a que terminou no domingo anterior; no domingo em curso (ainda não terminou), a anterior
    expect(retroWindow(new Date('2026-10-28T15:00:00Z'), TZ).to).toBe('2026-10-25');
    expect(retroWindow(new Date('2026-10-25T20:00:00Z'), TZ).to).toBe('2026-10-18');
  });

  it('a semana que atravessa a volta do horário de verão tem 7 dias de calendário (25 h num deles)', () => {
    const w = retroWindow(new Date('2026-11-02T15:00:00Z'), TZ); // 26/10 a 1/11; o horário volta em 1/11
    expect(w).toMatchObject({ from: '2026-10-26', to: '2026-11-01' });
    expect(w.end.getTime() - w.start.getTime()).toBe(7 * 24 * 3_600_000 + 3_600_000);
  });
});

describe('readWeekMargin', () => {
  it('soma pedidos, reembolso, custo, taxas e o gasto só do nível do conjunto', async () => {
    for (const [key, value] of Object.entries(ECONOMICS)) await t.setLimit(key, value);
    const product = await seedProduct();
    await order(product.variant, 2, 4998);
    await order(product.variant, 1, 2499);
    await appendEvent(t.db.admin, {
      id: uuidv7(),
      type: 'shopify.refund.created',
      subjectType: 'order',
      subjectId: 'gid://shopify/Order/1',
      actor: 'shopify',
      correlationId: uuidv7(),
      payload: { orderGid: 'gid://shopify/Order/1', amountCents: 1000 },
    });
    await spendDays();

    const result = await readWeekMargin(t.scheduler, window);
    if (result.status !== 'ok') throw new Error(`esperava ok: ${JSON.stringify(result)}`);
    expect(result).toMatchObject({
      orders: 2,
      units: 3,
      revenueCents: 4998 + 2499 - 1000,
      refundsCents: 1000,
      cogsCents: 3 * 800,
      shippingCents: 3 * 300,
      adSpendCents: 6 * 1000, // o anúncio repete o gasto do conjunto e não entra de novo
      openAdDays: 0,
    });
    expect(result.contributionCents).toBe(
      result.revenueCents - result.cogsCents - result.shippingCents - result.feesCents - 6000,
    );
  });

  it('sem as taxas do dono, nenhum número: diz o que falta (INV-011)', async () => {
    const product = await seedProduct();
    await order(product.variant, 1, 2499);
    const result = await readWeekMargin(t.scheduler, window);
    expect(result.status).toBe('missing');
    if (result.status === 'missing') {
      expect(result.missing).toContain('ads.economics.payment_fee_bps');
    }
  });

  it('produto sem custo cadastrado: falta dado, não vira custo zero', async () => {
    for (const [key, value] of Object.entries(ECONOMICS)) await t.setLimit(key, value);
    const product = await seedProduct(null);
    await order(product.variant, 1, 2499);
    const result = await readWeekMargin(t.scheduler, window);
    expect(result).toEqual({ status: 'missing', missing: [`product.unit_cost:${product.id}`] });
  });

  it('o mesmo pedido entregue duas vezes conta uma só', async () => {
    for (const [key, value] of Object.entries(ECONOMICS)) await t.setLimit(key, value);
    const product = await seedProduct();
    const gid = 'gid://shopify/Order/777';
    for (let i = 0; i < 2; i += 1) {
      await appendEvent(t.db.admin, {
        id: uuidv7(),
        type: 'shopify.order.paid',
        subjectType: 'order',
        subjectId: gid,
        actor: 'shopify',
        correlationId: uuidv7(),
        payload: {
          orderGid: gid,
          lines: [{ variantGid: product.variant, quantity: 1, unitPriceCents: 2499 }],
          totalCents: 2499,
        },
      });
    }
    const result = await readWeekMargin(t.scheduler, window);
    if (result.status !== 'ok') throw new Error('esperava ok');
    expect(result.orders).toBe(1);
  });

  it('semana sem pedido nem anúncio: tudo zero, sem exigir taxa', async () => {
    const result = await readWeekMargin(t.scheduler, retroWindow(NOW, TZ, 3));
    expect(result).toMatchObject({
      status: 'ok',
      orders: 0,
      revenueCents: 0,
      contributionCents: 0,
    });
  });
});
