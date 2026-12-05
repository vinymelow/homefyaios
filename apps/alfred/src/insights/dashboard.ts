/**
 * O Painel (ADR-069; T-1532): os números principais num período, para a tela `/painel` do Jarvis. Só leitura, com `api_rw`.
 *
 * - **Período** no fuso da LOJA (o dia de vendas segue a loja, IMPLEMENTATION §1): `today` é o dia de hoje até agora; `7d` e `30d` terminam hoje.
 * - **Margem de contribuição:** o mesmo motor da retro semanal (`computeWeekMargin`, G-177), com uma diferença deliberada: aqui o gasto de
 *   anúncio conta TAMBÉM os dias ainda abertos (a última leitura deles). O período inclui hoje, e deixar o gasto de hoje de fora poria a receita
 *   de hoje sem o custo dela, e a margem sairia maior do que é. O número aberto só pode crescer, então a margem mostrada é a conservadora.
 * - **Anúncios:** os dias pelo rótulo de calendário da conta (`day_label`), só o nível do conjunto (o anúncio repete o gasto do conjunto).
 * - **Custo do sistema:** o `cost_ledger` (IA, mídia gerada, raspagem) da janela.
 */
import type {
  DashboardMargin,
  DashboardPeriod,
  DashboardProduct,
  DashboardResponse,
} from '@homefy/contracts/dashboard';
import { addDays, dayBoundsUtc, localDate } from '@homefy/core';
import type { Queryable } from '@homefy/db';
import { readOwnerParams } from '../ads/params';
import { breakevenOf } from '../ads/view';
import { readSalesInputs } from './week-data';
import { computeWeekMargin } from './week-margin';

const PERIOD_DAYS: Record<DashboardPeriod, number> = { today: 1, '7d': 7, '30d': 30 };

/** Os estágios do caminho do anúncio: da página no ar em diante (o resto aparece só se vendeu ou gastou no período). */
const AD_PATH_STAGES = new Set([
  'PUBLISHED',
  'CREATIVE_BRIEF',
  'CREATIVES',
  'CREATIVE_REVIEW',
  'AD_TEST_READY',
  'TESTING',
  'LEARN',
  'SCALING',
  'FATIGUE',
  'PAUSED_STOCK',
]);

export interface DashboardWindow {
  key: DashboardPeriod;
  from: string;
  to: string;
  start: Date;
  /** O fim exclusivo: o fim do último dia (o futuro não tem pedido, então não muda nada para hoje). */
  end: Date;
}

export function dashboardWindow(
  period: DashboardPeriod,
  now: Date,
  timeZone: string,
): DashboardWindow {
  const to = localDate(now, timeZone);
  const from = addDays(to, -(PERIOD_DAYS[period] - 1));
  return {
    key: period,
    from,
    to,
    start: dayBoundsUtc(from, timeZone).start,
    end: dayBoundsUtc(to, timeZone).end,
  };
}

export interface DashboardOptions {
  period: DashboardPeriod;
  now: Date;
  storeTimeZone: string;
  /** `knowledge/ops/ads.yaml`: sem coleta há mais que isto, o dado de anúncio é velho. */
  staleAfterMinutes: number;
}

const ratioMilli = (num: number, den: number): number | null =>
  den > 0 ? Math.trunc((num * 1000) / den) : null;

export async function readDashboard(
  db: Queryable,
  options: DashboardOptions,
): Promise<DashboardResponse> {
  const window = dashboardWindow(options.period, options.now, options.storeTimeZone);

  const [sales, lastOrder, adTotals, adByProduct, accounts, costs, productRows, owner] =
    await Promise.all([
      readSalesInputs(db, window.start, window.end),
      db.query<{ ts: Date | null }>(
        `SELECT max(ts) AS ts FROM events WHERE type = 'shopify.order.paid'`,
      ),
      db.query<{
        spend: string;
        purchases: string;
        revenue: string;
        open_days: string;
      }>(
        `WITH latest AS (
           SELECT DISTINCT ON (m.entity_id, m.day_start)
                  m.day_label, m.day_closed, m.spend_cents, m.purchases, m.revenue_cents
             FROM metrics_daily m JOIN ad_entities e ON e.id = m.entity_id
            WHERE e.level = 'adset' AND m.day_label >= $1 AND m.day_label <= $2
            ORDER BY m.entity_id, m.day_start, m.revision DESC
         )
         SELECT COALESCE(sum(spend_cents), 0)::text AS spend,
                COALESCE(sum(purchases), 0)::text AS purchases,
                COALESCE(sum(revenue_cents), 0)::text AS revenue,
                count(DISTINCT day_label) FILTER (WHERE NOT day_closed)::text AS open_days
           FROM latest`,
        [window.from, window.to],
      ),
      db.query<{ product_id: string; spend: string; purchases: string }>(
        `WITH latest AS (
           SELECT DISTINCT ON (m.entity_id, m.day_start) e.product_id, m.spend_cents, m.purchases
             FROM metrics_daily m JOIN ad_entities e ON e.id = m.entity_id
            WHERE e.level = 'adset' AND e.product_id IS NOT NULL
              AND m.day_label >= $1 AND m.day_label <= $2
            ORDER BY m.entity_id, m.day_start, m.revision DESC
         )
         SELECT product_id::text, sum(spend_cents)::text AS spend, sum(purchases)::text AS purchases
           FROM latest GROUP BY product_id`,
        [window.from, window.to],
      ),
      db.query<{ accounts: string; last_metrics_at: Date | null }>(
        `SELECT count(*)::text AS accounts, max(last_metrics_at) AS last_metrics_at FROM ad_accounts`,
      ),
      db.query<{ provider: string; micros: string }>(
        `SELECT provider, sum(cost_usd_micros)::text AS micros
           FROM cost_ledger WHERE ts >= $1 AND ts < $2
          GROUP BY provider ORDER BY sum(cost_usd_micros) DESC, provider`,
        [window.start, window.end],
      ),
      db.query<{ id: string; title: string; stage: DashboardProduct['stage'] }>(
        `SELECT id::text, title, stage FROM products ORDER BY title, id`,
      ),
      readOwnerParams(db),
    ]);

  // --- Vendas e margem ---------------------------------------------------------------------------
  let units = 0;
  let gross = 0;
  const soldByProduct = new Map<string, { units: number; revenue: number }>();
  for (const order of sales.orders) {
    gross += order.totalCents;
    for (const line of order.lines) {
      units += line.quantity;
      if (line.productId === null) continue;
      const acc = soldByProduct.get(line.productId) ?? { units: 0, revenue: 0 };
      acc.units += line.quantity;
      acc.revenue += line.unitPriceCents * line.quantity;
      soldByProduct.set(line.productId, acc);
    }
  }

  const ad = adTotals.rows[0];
  const adSpend = Number(ad?.spend ?? 0);
  const adPurchases = Number(ad?.purchases ?? 0);
  const platformRevenue = Number(ad?.revenue ?? 0);
  const openDays = Number(ad?.open_days ?? 0);

  const result = computeWeekMargin({ ...sales, adSpendCents: adSpend, openAdDays: openDays });
  const margin: DashboardMargin =
    result.status === 'missing'
      ? { status: 'missing', missing: result.missing }
      : {
          status: 'ok',
          revenueCents: result.revenueCents,
          refundsCents: result.refundsCents,
          cogsCents: result.cogsCents,
          shippingCents: result.shippingCents,
          feesCents: result.feesCents,
          adSpendCents: result.adSpendCents,
          contributionCents: result.contributionCents,
          contributionBps: result.contributionBps,
          merMilli: result.merMilli,
        };

  // --- Anúncios ----------------------------------------------------------------------------------
  const account = accounts.rows[0];
  const connected = Number(account?.accounts ?? 0) > 0;
  const lastMetricsAt = account?.last_metrics_at ?? null;
  const stale =
    connected &&
    (lastMetricsAt === null ||
      options.now.getTime() - lastMetricsAt.getTime() > options.staleAfterMinutes * 60_000);

  // --- Produtos ----------------------------------------------------------------------------------
  const adOf = new Map(
    adByProduct.rows.map((r) => [
      r.product_id,
      { spend: Number(r.spend), purchases: Number(r.purchases) },
    ]),
  );
  const products: DashboardProduct[] = [];
  for (const p of productRows.rows) {
    const sold = soldByProduct.get(p.id);
    const spent = adOf.get(p.id);
    if (!AD_PATH_STAGES.has(p.stage) && sold === undefined && spent === undefined) continue;
    if (products.length >= 200) break;
    const { breakevenCpaCents } = await breakevenOf(db, p.id, owner);
    products.push({
      productId: p.id,
      title: p.title,
      stage: p.stage,
      unitsSold: sold?.units ?? 0,
      revenueCents: sold?.revenue ?? 0,
      adSpendCents: spent?.spend ?? 0,
      purchases: spent?.purchases ?? 0,
      breakevenCpaCents,
    });
  }
  // Quem vendeu ou gastou mais primeiro; depois o nome.
  products.sort(
    (a, b) =>
      b.revenueCents - a.revenueCents ||
      b.adSpendCents - a.adSpendCents ||
      a.title.localeCompare(b.title),
  );

  const byProvider = costs.rows.map((r) => ({ provider: r.provider, micros: Number(r.micros) }));
  return {
    generatedAt: options.now.toISOString(),
    period: {
      key: window.key,
      from: window.from,
      to: window.to,
      timeZone: options.storeTimeZone,
    },
    sales: {
      orders: sales.orders.length,
      units,
      grossCents: gross,
      refundsCents: sales.refundsCents,
      averageOrderCents: sales.orders.length > 0 ? Math.floor(gross / sales.orders.length) : null,
      lastOrderAt: lastOrder.rows[0]?.ts?.toISOString() ?? null,
    },
    margin,
    ads: {
      connected,
      spendCents: adSpend,
      purchases: adPurchases,
      platformRevenueCents: platformRevenue,
      roasMilli: ratioMilli(platformRevenue, adSpend),
      cpaCents: adPurchases > 0 ? Math.round(adSpend / adPurchases) : null,
      openDays,
      lastMetricsAt: lastMetricsAt?.toISOString() ?? null,
      stale,
    },
    systemCost: {
      totalMicros: byProvider.reduce((sum, r) => sum + r.micros, 0),
      byProvider,
    },
    products,
  };
}
