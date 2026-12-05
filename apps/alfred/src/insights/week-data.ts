/**
 * Os números da semana vindos do banco (M7; T-711; RECONCILIATION G-177): pedidos e reembolsos do Ledger (`shopify.order.paid`,
 * `shopify.refund.created`), o custo de cada produto, as taxas do dono (`limits`) e o gasto dos dias FECHADOS da plataforma. Só leitura.
 * Quem roda é o agendador (tem `limits` e as métricas); o A8, que não lê `limits` (papel `agents_rw`), recebe o resultado no pedido da tarefa.
 *
 * A semana é a da skill `weekly-retro`: de segunda 00:00 a domingo 23:59 no fuso da loja, a ÚLTIMA que já terminou por inteiro. Ela só vale depois
 * da meia-noite de domingo (o dia de anúncio só fecha então): contar o domingo em curso poria a receita dele e deixaria o gasto de fora, e a margem
 * sairia maior do que é. Por isso a retro roda na madrugada de segunda (`knowledge/ops/insights.yaml`), a tempo do briefing de segunda.
 */
import { addDays, dayBoundsUtc, localDate } from '@homefy/core';
import type { Queryable } from '@homefy/db';
import { readOwnerParams } from '../ads/params';
import {
  computeWeekMargin,
  type WeekEconomics,
  type WeekMarginResult,
  type WeekOrder,
  type WeekProductCost,
} from './week-margin';

export const RETRO_DAYS = 7;
const SUNDAY = 0;

export interface RetroWindow {
  /** O primeiro e o último dia civil da semana, no fuso da loja (`AAAA-MM-DD`). */
  from: string;
  to: string;
  /** Instantes UTC: o começo do primeiro dia (inclusivo) e o começo do dia seguinte ao último (exclusivo). */
  start: Date;
  end: Date;
  /** A chave da janela em `insight_reports.window_key`: a semana que termina em `to`. */
  windowKey: string;
}

/** O dia da semana (0 = domingo) de uma data civil `AAAA-MM-DD`: conta de calendário, sem fuso (meio-dia UTC não muda de dia). */
const weekdayOf = (day: string): number => new Date(`${day}T12:00:00Z`).getUTCDay();

/**
 * A última semana de segunda a domingo que já terminou por inteiro no fuso da loja. `weeksBack = 1` é a semana anterior a ela (a linha de base).
 * Numa segunda-feira é a que terminou ontem; em qualquer outro dia, a que terminou no último domingo.
 */
export function retroWindow(now: Date, timeZone: string, weeksBack = 0): RetroWindow {
  const today = localDate(now, timeZone);
  const sinceSunday = (weekdayOf(today) - SUNDAY + 7) % 7 || 7; // hoje, se for domingo, ainda não terminou: vale o domingo anterior
  const to = addDays(today, -sinceSunday - RETRO_DAYS * weeksBack);
  const from = addDays(to, -(RETRO_DAYS - 1));
  return {
    from,
    to,
    start: dayBoundsUtc(from, timeZone).start,
    end: dayBoundsUtc(to, timeZone).end,
    windowKey: `week-ending-${to}`,
  };
}

interface OrderRow {
  subject_id: string;
  ts: Date;
  payload: {
    totalCents: number;
    lines: { variantGid: string; quantity: number; unitPriceCents: number }[];
  };
}

/** Os pedidos pagos e os reembolsos de uma janela, o custo de cada produto e as taxas do dono: a entrada do motor da margem sem o gasto. */
export interface SalesInputs {
  orders: WeekOrder[];
  refundsCents: number;
  products: Map<string, WeekProductCost>;
  economics: WeekEconomics;
}

/**
 * Lê do Ledger os pedidos pagos (um por pedido: a primeira entrega vale, `DISTINCT ON`) e os reembolsos de `[start, end)`, o custo de cada
 * produto e as taxas do dono. Usado pela retro (a semana) e pelo Painel (ADR-069: hoje, 7 e 30 dias).
 */
export async function readSalesInputs(db: Queryable, start: Date, end: Date): Promise<SalesInputs> {
  const [orderRows, refundRows, variantRows, productRows, owner] = await Promise.all([
    db.query<OrderRow>(
      `SELECT DISTINCT ON (subject_id) subject_id, ts, payload
         FROM events
        WHERE type = 'shopify.order.paid' AND ts >= $1 AND ts < $2
        ORDER BY subject_id, seq`,
      [start, end],
    ),
    db.query<{ cents: string }>(
      `SELECT COALESCE(sum((payload->>'amountCents')::bigint), 0)::text AS cents
         FROM events
        WHERE type = 'shopify.refund.created' AND ts >= $1 AND ts < $2`,
      [start, end],
    ),
    db.query<{ shopify_gid: string; product_id: string }>(
      'SELECT shopify_gid, product_id::text FROM product_variants',
    ),
    db.query<{ id: string; unit_cost_cents: string | null; shipping_cost_cents: string | null }>(
      'SELECT id::text, unit_cost_cents::text, shipping_cost_cents::text FROM products',
    ),
    readOwnerParams(db),
  ]);

  const productOfVariant = new Map(variantRows.rows.map((v) => [v.shopify_gid, v.product_id]));
  const products = new Map<string, WeekProductCost>(
    productRows.rows.map((p) => [
      p.id,
      {
        unitCostCents: p.unit_cost_cents === null ? null : Number(p.unit_cost_cents),
        shippingCostCents: p.shipping_cost_cents === null ? null : Number(p.shipping_cost_cents),
      },
    ]),
  );
  const orders: WeekOrder[] = orderRows.rows.map((row) => ({
    totalCents: row.payload.totalCents,
    lines: row.payload.lines.map((line) => ({
      productId: productOfVariant.get(line.variantGid) ?? null,
      quantity: line.quantity,
      unitPriceCents: line.unitPriceCents,
    })),
  }));
  return {
    orders,
    refundsCents: Number(refundRows.rows[0]?.cents ?? 0),
    products,
    economics: {
      paymentFeeBps: owner.economics.paymentFeeBps,
      paymentFeeFixedCents: owner.economics.paymentFeeFixedCents,
      taxesBps: owner.economics.taxesBps,
    },
  };
}

/** A margem de contribuição de uma semana, ou o que falta para calculá-la (INV-011). */
export async function readWeekMargin(
  db: Queryable,
  window: RetroWindow,
): Promise<WeekMarginResult> {
  const [sales, spendRows] = await Promise.all([
    readSalesInputs(db, window.start, window.end),
    // Só o nível do conjunto: o anúncio repete o gasto do conjunto, e somar os dois contaria tudo duas vezes.
    db.query<{ spend: string; open_days: string }>(
      `WITH latest AS (
         SELECT DISTINCT ON (m.entity_id, m.day_start) m.day_start, m.day_closed, m.spend_cents
           FROM metrics_daily m JOIN ad_entities e ON e.id = m.entity_id
          WHERE e.level = 'adset' AND m.day_start >= $1 AND m.day_start < $2
          ORDER BY m.entity_id, m.day_start, m.revision DESC
       )
       SELECT COALESCE(sum(spend_cents) FILTER (WHERE day_closed), 0)::text AS spend,
              count(DISTINCT day_start) FILTER (WHERE NOT day_closed)::text AS open_days
         FROM latest`,
      [window.start, window.end],
    ),
  ]);
  const spend = spendRows.rows[0];
  return computeWeekMargin({
    ...sales,
    adSpendCents: Number(spend?.spend ?? 0),
    openAdDays: Number(spend?.open_days ?? 0),
  });
}
