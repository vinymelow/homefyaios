/**
 * O envelope de orçamento de um produto, lido do banco (M6; ADR-047 pontos 6 e 9): preço e custo do produto + as taxas e os tetos do dono →
 * E2 → envelope. UMA leitura para três usos que nunca podem divergir: a ferramenta `get_margin_envelope` do A7, o validador do plano e a
 * conferência do pedido. Só lê. Faltou qualquer dado, o resultado é `missing` com os NOMES do que falta (chaves de `limits` ou campos do
 * produto) e nenhum teste nasce (Blueprint §9.1, INV-011).
 */
import type { AdPlanRound } from '@homefy/contracts/agents';
import { localDate } from '@homefy/core';
import type { Queryable } from '@homefy/db';
import { computeE2, computeEnvelope, type EnvelopeField, type EnvelopeResult } from './e2';
import { cpmMultiplierMilli, loadCpmBands, type CpmBand } from './season';
import { E2_MISSING_NAME, E2_LIMIT_KEY } from './params';

/** A chave de `limits` de cada entrada do envelope (o relatório de "falta definir"). */
export const ENVELOPE_LIMIT_KEY: Record<EnvelopeField, string> = {
  targetCpaRatioBps: 'ads.target_cpa_ratio_bps',
  maxTestBudgetPerConceptCapCents: 'ads.max_test_budget_per_concept_cents',
  testWindowDays: 'ads.test_window_days',
  minDailyBudgetPerAdsetCents: 'ads.min_daily_budget_per_adset_cents',
  dailyAccountCapCents: 'ads.daily_spend_cap_cents',
  testBudgetBreakevenMultiple: 'ads.test_budget_breakeven_multiple',
};

export type EnvelopeOk = Extract<EnvelopeResult, { status: 'ok' }>;

export type ProductEnvelope =
  | { status: 'ok'; envelope: EnvelopeOk; marginBps: number; priceCents: number }
  | { status: 'no_margin'; contributionMarginCents: number }
  | { status: 'missing'; missing: string[] };

export interface EnvelopeOptions {
  /** Hoje, no fuso da loja (`YYYY-MM-DD`): escolhe o multiplicador sazonal do CPM. */
  today: string;
  bands?: readonly CpmBand[];
}

export async function readProductEnvelope(
  db: Queryable,
  productId: string,
  options: EnvelopeOptions,
): Promise<ProductEnvelope> {
  const keys = [...Object.values(ENVELOPE_LIMIT_KEY), ...Object.values(E2_LIMIT_KEY)];
  const { rows: limitRows } = await db.query<{ key: string; value: string }>(
    'SELECT key, value::text AS value FROM limits WHERE key = ANY($1::text[])',
    [keys],
  );
  const limit = new Map(limitRows.map((r) => [r.key, Number(r.value)]));
  const get = (key: string): number | null => limit.get(key) ?? null;

  const { rows } = await db.query<{
    unit_cost_cents: string | null;
    shipping_cost_cents: string | null;
    price_cents: string | null;
    variant_price: string | null;
  }>(
    `SELECT p.unit_cost_cents::text, p.shipping_cost_cents::text, p.price_cents::text,
            (SELECT min(v.price_cents) FROM product_variants v WHERE v.product_id = p.id AND v.removed_at IS NULL)::text AS variant_price
       FROM products p WHERE p.id = $1`,
    [productId],
  );
  const product = rows[0];
  if (product === undefined) return { status: 'missing', missing: ['product.link'] };
  const num = (v: string | null): number | null => (v === null ? null : Number(v));

  const e2 = computeE2({
    priceCents: num(product.price_cents) ?? num(product.variant_price),
    unitCostCents: num(product.unit_cost_cents),
    shippingCostCents: num(product.shipping_cost_cents),
    paymentFeeBps: get(E2_LIMIT_KEY.paymentFeeBps),
    paymentFeeFixedCents: get(E2_LIMIT_KEY.paymentFeeFixedCents),
    returnsAllowanceBps: get(E2_LIMIT_KEY.returnsAllowanceBps),
    taxesBps: get(E2_LIMIT_KEY.taxesBps),
  });
  if (e2.status === 'missing') {
    return { status: 'missing', missing: e2.missing.map((f) => E2_MISSING_NAME[f]) };
  }
  if (e2.status === 'no_margin') {
    return { status: 'no_margin', contributionMarginCents: e2.contributionMarginCents };
  }

  const envelope = computeEnvelope({
    e2,
    targetCpaRatioBps: get(ENVELOPE_LIMIT_KEY.targetCpaRatioBps),
    maxTestBudgetPerConceptCapCents: get(ENVELOPE_LIMIT_KEY.maxTestBudgetPerConceptCapCents),
    testWindowDays: get(ENVELOPE_LIMIT_KEY.testWindowDays),
    minDailyBudgetPerAdsetCents: get(ENVELOPE_LIMIT_KEY.minDailyBudgetPerAdsetCents),
    dailyAccountCapCents: get(ENVELOPE_LIMIT_KEY.dailyAccountCapCents),
    testBudgetBreakevenMultiple: get(ENVELOPE_LIMIT_KEY.testBudgetBreakevenMultiple),
    cpmMultiplierMilli: cpmMultiplierMilli(options.today, options.bands ?? loadCpmBands()),
  });
  if (envelope.status === 'missing') {
    return { status: 'missing', missing: envelope.missing.map((f) => ENVELOPE_LIMIT_KEY[f]) };
  }
  return { status: 'ok', envelope, marginBps: e2.marginBps, priceCents: e2.priceCents };
}

/** Hoje no fuso da loja, para o multiplicador sazonal. */
export const storeToday = (now: Date, storeTimeZone: string): string =>
  localDate(now, storeTimeZone);

/** O envelope como o job do A7 o leva (`AgentJob.adPlan`): os nove números do E2, sem o `status` (o contrato é estrito). */
export function toAdPlanRound(envelope: EnvelopeOk): AdPlanRound {
  const { status: _status, ...numbers } = envelope;
  return { envelope: numbers };
}
