/**
 * O primeiro passo da retro semanal (T-712; G-177), com Postgres e fila reais: o agendador calcula a semana e a anterior e entrega ao A8. Faltou
 * dado, a retro não roda e o dono vê o motivo (nenhum número inventado, nenhum modelo chamado: INV-011). Repetir a janela não duplica.
 */
import { addDays, dayBoundsUtc, localDate, uuidv7 } from '@homefy/core';
import { appendEvent } from '@homefy/db';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { loadInsightsConfig, parseInsightsConfig } from '../../src/insights/config';
import { prepareWeeklyRetro } from '../../src/insights/prepare';
import { INSIGHT_QUEUES, InsightRetroJob } from '../../src/insights/queues';
import { PgBossQueue } from '../../src/lib/queue';
import { createAdsBench, type AdsBench } from '../ads/bench';

const TZ = 'America/Denver';
// Os eventos do teste nascem com o relógio do banco (agora): a janela (segunda a domingo) precisa conter hoje, então a ocorrência "vence" na segunda seguinte.
const today = localDate(new Date(), TZ);
const daysToNextMonday = (8 - new Date(`${today}T12:00:00Z`).getUTCDay()) % 7 || 7;
const DUE = new Date(
  dayBoundsUtc(addDays(today, daysToNextMonday), TZ).start.getTime() + 12 * 3_600_000,
).toISOString();

let t: AdsBench;
let jobs: PgBossQueue;
beforeEach(async () => {
  t = await createAdsBench({ queues: true });
  jobs = new PgBossQueue({ pool: t.scheduler });
  await jobs.start();
});
afterEach(async () => {
  await jobs.stop();
  await t.close();
});

const pending = async (): Promise<{ data: unknown }[]> =>
  (
    await t.db.admin.query(`SELECT data FROM pgboss.job WHERE name = $1 ORDER BY created_on`, [
      INSIGHT_QUEUES.retro,
    ])
  ).rows;

async function seedSale(): Promise<void> {
  const product = uuidv7();
  const variant = `gid://shopify/ProductVariant/${Math.floor(Math.random() * 1e9)}`;
  await t.db.admin.query(
    `INSERT INTO products (id, title, stage, market, source_url, unit_cost_cents, shipping_cost_cents, price_cents)
     VALUES ($1, 'Rack', 'PUBLISHED', 'US', $2, 800, 300, 2499)`,
    [product, `https://supplier.example/${product}`],
  );
  await t.db.admin.query(
    `INSERT INTO product_variants (shopify_gid, product_id, price_cents, inventory_qty, synced_at) VALUES ($1, $2, 2499, 40, now())`,
    [variant, product],
  );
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
      lines: [{ variantGid: variant, quantity: 1, unitPriceCents: 2499 }],
      totalCents: 2499,
    },
  });
}

const deps = () => ({ pool: t.scheduler, jobs, timeZone: TZ, logger: t.log });

describe('prepareWeeklyRetro', () => {
  it('com a semana fechando, enfileira UM pedido ao A8 com a semana e a anterior; repetir a janela não duplica', async () => {
    for (const [key, value] of Object.entries({
      'ads.economics.payment_fee_bps': 290,
      'ads.economics.payment_fee_fixed_cents': 30,
      'ads.economics.returns_allowance_bps': 300,
      'ads.economics.taxes_bps': 0,
    })) {
      await t.setLimit(key, value);
    }
    await seedSale();
    expect(await prepareWeeklyRetro(deps(), { dueAt: DUE })).toBe('queued');
    const [job] = await pending();
    const parsed = InsightRetroJob.parse(job?.data);
    expect(parsed.round.current).toMatchObject({
      status: 'ok',
      orders: 1,
      units: 1,
      revenueCents: 2499,
    });
    // a semana anterior não tem pedido nem gasto: fecha em zero e serve de linha de base
    expect(parsed.round.baseline).toMatchObject({ status: 'ok', orders: 0, revenueCents: 0 });
    expect(parsed.round.windowKey).toMatch(/^week-ending-\d{4}-\d{2}-\d{2}$/);
    expect(parsed.round.timezone).toBe(TZ);

    expect(await prepareWeeklyRetro(deps(), { dueAt: DUE })).toBe('already_queued');
    expect(await pending()).toHaveLength(1);
  });

  it('faltou dado do dono: não enfileira, e o feed diz o que falta (health.degraded)', async () => {
    await seedSale(); // sem as taxas do dono
    expect(await prepareWeeklyRetro(deps(), { dueAt: DUE })).toBe('missing_data');
    expect(await pending()).toHaveLength(0);
    const events = await t.events('health.degraded');
    const mine = events.find((e) => e.payload.component === 'insights');
    expect(mine).toBeDefined();
    expect(String(mine?.payload.detail)).toContain('ads.economics.payment_fee_bps');
    // repetir a mesma janela não emite de novo
    await prepareWeeklyRetro(deps(), { dueAt: DUE });
    expect(
      (await t.events('health.degraded')).filter((e) => e.payload.component === 'insights'),
    ).toHaveLength(1);
  });

  it('uma ocorrência malformada é descartada sem enfileirar', async () => {
    expect(await prepareWeeklyRetro(deps(), { dueAt: 'ontem' })).toBe('malformed');
    expect(await pending()).toHaveLength(0);
  });
});

describe('insights.yaml', () => {
  it('o arquivo do repositório carrega: segunda de madrugada no fuso da loja', () => {
    expect(loadInsightsConfig()).toEqual({ retroDay: 'monday', retroAt: '01:00' });
  });

  it('dia, hora ou campo desconhecido impedem o boot, com a causa', () => {
    expect(() => parseInsightsConfig('retro: { day: someday, at: "19:00" }')).toThrow(/retro.day/);
    expect(() => parseInsightsConfig('retro: { day: sunday, at: "7pm" }')).toThrow(/retro.at/);
    expect(() => parseInsightsConfig('retro: { day: sunday, at: "19:00", extra: 1 }')).toThrow(
      /extra|Unrecognized/i,
    );
    expect(() => parseInsightsConfig('{{')).toThrow(/YAML inválido/);
  });
});
