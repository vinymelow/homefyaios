/**
 * O que a tela Anúncios lê (M6, T-610; ADR-047 pontos 1, 10 e 12): o banco vira os contratos de `@homefy/contracts/ads`, sempre em inteiros
 * (INV-010). Só leitura, mais a resposta do dono ao registro de sombra. O Alfred não calcula nada novo aqui: soma o que a ingestão gravou
 * (a ÚLTIMA revisão de cada dia, `metrics_daily` é só-acréscimo) e mostra a defasagem do dado contra o relógio da API.
 */
import {
  AdsOverview,
  AdsProductDetail,
  ShadowReport,
  type AdsAccountView,
  type AdsEntityView,
  type AdsMetricsTotals,
  type AdsProductRow,
  type E1State,
  type ShadowAnswer,
  type ShadowRecord,
} from '@homefy/contracts/ads';
import { E1_RULES } from '@homefy/contracts/ads';
import type { Queryable } from '@homefy/db';
import { computeE2 } from './e2';
import { isStale, minutesSince } from './freshness';
import {
  E2_MISSING_NAME,
  readOwnerParams,
  rulesInactiveByParams,
  type OwnerParams,
} from './params';

export interface AdsViewOptions {
  now: Date;
  /** Quantos dias entram em cada soma (`ingest.lookback_days` de `knowledge/ops/ads.yaml`). */
  windowDays: number;
  /** Depois de quantos minutos sem coleta o dado é velho (`ingest.stale_after_minutes`). */
  staleAfterMinutes: number;
}

// --- Somas -------------------------------------------------------------------------------------------------------------

interface Sums {
  days: number;
  lastDay: string | null;
  spend: number;
  impressions: number;
  clicks: number;
  addToCarts: number;
  purchases: number;
  revenue: number;
  frequencyMilli: number | null;
}

const EMPTY: Sums = {
  days: 0,
  lastDay: null,
  spend: 0,
  impressions: 0,
  clicks: 0,
  addToCarts: 0,
  purchases: 0,
  revenue: 0,
  frequencyMilli: null,
};

/** Pura: dos números somados aos derivados, em inteiros. CPA arredonda para CIMA (custo), ROAS e CTR para baixo. */
export function totalsOf(s: Sums): AdsMetricsTotals {
  return {
    days: s.days,
    lastDay: s.lastDay,
    spendCents: s.spend,
    impressions: s.impressions,
    clicks: s.clicks,
    addToCarts: s.addToCarts,
    purchases: s.purchases,
    revenueCents: s.revenue,
    cpaCents: s.purchases > 0 ? Math.ceil(s.spend / s.purchases) : null,
    roasMilli: s.spend > 0 ? Math.floor((s.revenue * 1000) / s.spend) : null,
    ctrBps: s.impressions > 0 ? Math.floor((s.clicks * 10_000) / s.impressions) : null,
    frequencyMilli: s.frequencyMilli,
  };
}

export function addSums(a: Sums, b: Sums): Sums {
  return {
    days: Math.max(a.days, b.days),
    lastDay:
      a.lastDay === null
        ? b.lastDay
        : b.lastDay === null || a.lastDay > b.lastDay
          ? a.lastDay
          : b.lastDay,
    spend: a.spend + b.spend,
    impressions: a.impressions + b.impressions,
    clicks: a.clicks + b.clicks,
    addToCarts: a.addToCarts + b.addToCarts,
    purchases: a.purchases + b.purchases,
    revenue: a.revenue + b.revenue,
    // A frequência não soma: fica a do conjunto de maior frequência (a que mais cansa o público).
    frequencyMilli:
      a.frequencyMilli === null
        ? b.frequencyMilli
        : b.frequencyMilli === null
          ? a.frequencyMilli
          : Math.max(a.frequencyMilli, b.frequencyMilli),
  };
}

/** A soma de cada entidade nos últimos `windowDays` dias, na última revisão de cada dia. */
async function sumsByEntity(
  db: Queryable,
  now: Date,
  windowDays: number,
): Promise<Map<string, Sums>> {
  const since = new Date(now.getTime() - windowDays * 86_400_000);
  const { rows } = await db.query<{
    entity_id: string;
    days: string;
    last_day: string | null;
    spend: string;
    impressions: string;
    clicks: string;
    add_to_carts: string;
    purchases: string;
    revenue: string;
    frequency_milli: number | null;
  }>(
    `WITH latest AS (
       SELECT DISTINCT ON (m.entity_id, m.day_start)
              m.entity_id, m.day_start, m.day_label, m.spend_cents, m.impressions, m.clicks, m.add_to_carts, m.purchases,
              m.revenue_cents, m.frequency_milli
         FROM metrics_daily m
        WHERE m.day_start >= $1
        ORDER BY m.entity_id, m.day_start, m.revision DESC
     )
     SELECT entity_id, count(*)::text AS days, max(day_label) AS last_day,
            sum(spend_cents)::text AS spend, sum(impressions)::text AS impressions, sum(clicks)::text AS clicks,
            sum(add_to_carts)::text AS add_to_carts, sum(purchases)::text AS purchases, sum(revenue_cents)::text AS revenue,
            (array_agg(frequency_milli ORDER BY day_start DESC))[1] AS frequency_milli
       FROM latest GROUP BY entity_id`,
    [since],
  );
  return new Map(
    rows.map((r) => [
      r.entity_id,
      {
        days: Number(r.days),
        lastDay: r.last_day,
        spend: Number(r.spend),
        impressions: Number(r.impressions),
        clicks: Number(r.clicks),
        addToCarts: Number(r.add_to_carts),
        purchases: Number(r.purchases),
        revenue: Number(r.revenue),
        frequencyMilli: r.frequency_milli,
      },
    ]),
  );
}

// --- Equilíbrio -------------------------------------------------------------------------------------------------------------

/** O CPA de equilíbrio do E2 de um produto, e o que falta para ele fechar. */
export async function breakevenOf(
  db: Queryable,
  productId: string,
  owner: OwnerParams,
): Promise<{ breakevenCpaCents: number | null; missing: string[] }> {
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
  if (!product) return { breakevenCpaCents: null, missing: ['product.link'] };
  const num = (v: string | null): number | null => (v === null ? null : Number(v));
  const e2 = computeE2({
    priceCents: num(product.price_cents) ?? num(product.variant_price),
    unitCostCents: num(product.unit_cost_cents),
    shippingCostCents: num(product.shipping_cost_cents),
    ...owner.economics,
  });
  if (e2.status === 'ok') return { breakevenCpaCents: e2.breakevenCpaCents, missing: [] };
  if (e2.status === 'missing')
    return { breakevenCpaCents: null, missing: e2.missing.map((f) => E2_MISSING_NAME[f]) };
  return { breakevenCpaCents: null, missing: ['product.margin'] };
}

// --- Registros de sombra -----------------------------------------------------------------------------------------------------

interface ShadowSql {
  id: string;
  rule: ShadowRecord['rule'];
  action: ShadowRecord['action'];
  platform: 'meta';
  entity_external_id: string;
  level: ShadowRecord['level'];
  product_id: string | null;
  from_state: E1State;
  to_state: E1State;
  facts: Record<string, number>;
  summary: string;
  fired_at: Date;
  answer: ShadowAnswer | null;
  answered_at: Date | null;
}

const SHADOW_COLUMNS = `s.id, s.rule, s.action, e.platform, e.external_id AS entity_external_id, e.level, s.product_id,
  s.from_state, s.to_state, s.facts, s.summary, s.fired_at, s.answer, s.answered_at`;

const toShadow = (r: ShadowSql): ShadowRecord => ({
  id: r.id,
  rule: r.rule,
  action: r.action,
  platform: r.platform,
  entityExternalId: r.entity_external_id,
  level: r.level,
  productId: r.product_id,
  fromState: r.from_state,
  toState: r.to_state,
  facts: r.facts,
  summary: r.summary,
  firedAt: r.fired_at.toISOString(),
  answer: r.answer,
  answeredAt: r.answered_at === null ? null : r.answered_at.toISOString(),
});

/** Os registros de sombra, do mais novo ao mais antigo. `open`: só os sem resposta (ou adiados). */
export async function readShadow(
  db: Queryable,
  options: { open: boolean; limit: number; productId?: string },
): Promise<ShadowRecord[]> {
  const { rows } = await db.query<ShadowSql>(
    `SELECT ${SHADOW_COLUMNS}
       FROM ad_shadow_proposals s JOIN ad_entities e ON e.id = s.entity_id
      WHERE ($1::boolean IS FALSE OR s.answer IS NULL OR s.answer = 'defer')
        AND ($2::uuid IS NULL OR s.product_id = $2)
      ORDER BY s.fired_at DESC, s.id DESC LIMIT $3`,
    [options.open, options.productId ?? null, options.limit],
  );
  return rows.map(toShadow);
}

/** O relatório de concordância (ADR-047 pontos 1 e 12). */
export async function readShadowReport(db: Queryable): Promise<ShadowReport> {
  const { rows } = await db.query<{
    rule: ShadowRecord['rule'];
    fired: string;
    agree: string;
    disagree: string;
    unanswered: string;
    first: Date | null;
  }>(
    `SELECT rule, count(*)::text AS fired,
            count(*) FILTER (WHERE answer = 'agree')::text AS agree,
            count(*) FILTER (WHERE answer = 'disagree')::text AS disagree,
            count(*) FILTER (WHERE answer IS NULL OR answer = 'defer')::text AS unanswered,
            min(fired_at) AS first
       FROM ad_shadow_proposals GROUP BY rule`,
  );
  const byRule = new Map(rows.map((r) => [r.rule, r]));
  const bps = (agree: number, disagree: number): number | null =>
    agree + disagree === 0 ? null : Math.floor((agree * 10_000) / (agree + disagree));
  const reportRows = E1_RULES.flatMap((rule) => {
    const r = byRule.get(rule);
    if (!r) return [];
    const agree = Number(r.agree);
    const disagree = Number(r.disagree);
    return [
      {
        rule,
        fired: Number(r.fired),
        agree,
        disagree,
        unanswered: Number(r.unanswered),
        agreementBps: bps(agree, disagree),
      },
    ];
  });
  const agree = reportRows.reduce((sum, r) => sum + r.agree, 0);
  const disagree = reportRows.reduce((sum, r) => sum + r.disagree, 0);
  const owner = await readOwnerParams(db);
  const first = rows.map((r) => r.first).filter((d): d is Date => d !== null);
  return ShadowReport.parse({
    since:
      first.length === 0
        ? null
        : new Date(Math.min(...first.map((d) => d.getTime()))).toISOString(),
    totalFired: reportRows.reduce((sum, r) => sum + r.fired, 0),
    answered: agree + disagree,
    agreementBps: bps(agree, disagree),
    rows: reportRows,
    inactive: rulesInactiveByParams(owner.e1),
  });
}

// --- Visão geral e detalhe ---------------------------------------------------------------------------------------------------

/** O estado do E1 que mais pede atenção entre os conjuntos de um produto. */
const ATTENTION: readonly E1State[] = [
  'KILL',
  'FATIGUE',
  'PAUSED_STOCK',
  'SCALE',
  'SCALE_CANDIDATE',
  'LEARN',
  'TEST',
];

export async function readAdsOverview(
  db: Queryable,
  options: AdsViewOptions,
): Promise<AdsOverview> {
  const { now, windowDays, staleAfterMinutes } = options;
  const accounts = await db.query<{
    platform: 'meta';
    external_id: string;
    name: string;
    currency: string;
    state: AdsAccountView['state'];
    ingestible: boolean;
    last_metrics_at: Date | null;
  }>(
    `SELECT platform, external_id, name, currency, state, ingestible, last_metrics_at FROM ad_accounts ORDER BY created_at, external_id`,
  );
  const accountViews: AdsAccountView[] = accounts.rows.map((a) => ({
    platform: a.platform,
    externalId: a.external_id,
    name: a.name,
    currency: a.currency,
    state: a.state,
    ingestible: a.ingestible,
    lastMetricsAt: a.last_metrics_at === null ? null : a.last_metrics_at.toISOString(),
    metricsAgeMinutes: minutesSince(a.last_metrics_at, now),
    stale: isStale(a.last_metrics_at, now, staleAfterMinutes),
  }));

  const sums = await sumsByEntity(db, now, windowDays);
  const entities = await db.query<{
    id: string;
    level: 'campaign' | 'adset' | 'ad';
    status: 'paused' | 'active' | 'archived' | 'unknown';
    product_id: string;
    e1_state: E1State | null;
  }>(
    `SELECT id, level, status, product_id, e1_state FROM ad_entities WHERE product_id IS NOT NULL ORDER BY created_at, id`,
  );
  const owner = await readOwnerParams(db);
  const byProduct = new Map<string, typeof entities.rows>();
  for (const e of entities.rows)
    byProduct.set(e.product_id, [...(byProduct.get(e.product_id) ?? []), e]);

  const shadowOpen = await db.query<{ product_id: string | null; open: string; answered: string }>(
    `SELECT product_id,
            count(*) FILTER (WHERE answer IS NULL OR answer = 'defer')::text AS open,
            count(*) FILTER (WHERE answer IN ('agree', 'disagree'))::text AS answered
       FROM ad_shadow_proposals GROUP BY product_id`,
  );
  const lastShadow = await db.query<ShadowSql>(
    `SELECT DISTINCT ON (s.product_id) ${SHADOW_COLUMNS}
       FROM ad_shadow_proposals s JOIN ad_entities e ON e.id = s.entity_id
      WHERE s.product_id IS NOT NULL ORDER BY s.product_id, s.fired_at DESC, s.id DESC`,
  );

  const products: AdsProductRow[] = [];
  for (const [productId, list] of byProduct) {
    const info = await db.query<{ title: string; stage: AdsProductRow['stage'] }>(
      'SELECT title, stage FROM products WHERE id = $1',
      [productId],
    );
    const product = info.rows[0];
    if (!product) continue;
    const adsets = list.filter((e) => e.level === 'adset');
    const total = adsets.reduce((acc, e) => addSums(acc, sums.get(e.id) ?? EMPTY), EMPTY);
    const states = new Set(adsets.map((e) => e.e1_state).filter((s): s is E1State => s !== null));
    const last = lastShadow.rows.find((r) => r.product_id === productId);
    products.push({
      productId,
      title: product.title,
      stage: product.stage,
      campaigns: list.filter((e) => e.level === 'campaign').length,
      adsets: adsets.length,
      ads: list.filter((e) => e.level === 'ad').length,
      active: list.filter((e) => e.status === 'active').length,
      paused: list.filter((e) => e.status === 'paused').length,
      e1State: ATTENTION.find((s) => states.has(s)) ?? null,
      metrics: totalsOf(total),
      breakevenCpaCents: (await breakevenOf(db, productId, owner)).breakevenCpaCents,
      lastShadow:
        last === undefined
          ? null
          : {
              rule: last.rule,
              action: last.action,
              summary: last.summary,
              firedAt: last.fired_at.toISOString(),
              answer: last.answer,
            },
      openShadow: Number(shadowOpen.rows.find((r) => r.product_id === productId)?.open ?? 0),
    });
  }
  products.sort(
    (a, b) => b.metrics.spendCents - a.metrics.spendCents || a.title.localeCompare(b.title),
  );

  return AdsOverview.parse({
    asOf: now.toISOString(),
    windowDays,
    accounts: accountViews,
    products,
    shadow: {
      open: shadowOpen.rows.reduce((sum, r) => sum + Number(r.open), 0),
      answered: shadowOpen.rows.reduce((sum, r) => sum + Number(r.answered), 0),
    },
  });
}

export async function readAdsProduct(
  db: Queryable,
  productId: string,
  options: AdsViewOptions,
): Promise<AdsProductDetail | null> {
  const info = await db.query<{ title: string; stage: AdsProductRow['stage'] }>(
    'SELECT title, stage FROM products WHERE id = $1',
    [productId],
  );
  const product = info.rows[0];
  if (!product) return null;
  const sums = await sumsByEntity(db, options.now, options.windowDays);
  const rows = await db.query<{
    id: string;
    platform: 'meta';
    level: 'campaign' | 'adset' | 'ad';
    external_id: string;
    parent_external_id: string | null;
    name: string;
    status: AdsEntityView['status'];
    daily_budget_cents: string | null;
    e1_state: E1State | null;
  }>(
    `SELECT e.id, e.platform, e.level, e.external_id, p.external_id AS parent_external_id, e.name, e.status,
            e.daily_budget_cents::text AS daily_budget_cents, e.e1_state
       FROM ad_entities e LEFT JOIN ad_entities p ON p.id = e.parent_id
      WHERE e.product_id = $1
      ORDER BY CASE e.level WHEN 'campaign' THEN 0 WHEN 'adset' THEN 1 ELSE 2 END, e.created_at, e.id`,
    [productId],
  );
  const owner = await readOwnerParams(db);
  const { breakevenCpaCents, missing } = await breakevenOf(db, productId, owner);
  return AdsProductDetail.parse({
    productId,
    title: product.title,
    stage: product.stage,
    asOf: options.now.toISOString(),
    windowDays: options.windowDays,
    breakevenCpaCents,
    missing,
    entities: rows.rows.map((r): AdsEntityView => ({
      id: r.id,
      platform: r.platform,
      level: r.level,
      externalId: r.external_id,
      parentExternalId: r.parent_external_id,
      name: r.name,
      status: r.status,
      dailyBudgetCents: r.daily_budget_cents === null ? null : Number(r.daily_budget_cents),
      e1State: r.e1_state,
      metrics: totalsOf(sums.get(r.id) ?? EMPTY),
    })),
    shadow: await readShadow(db, { open: false, limit: 50, productId }),
  });
}
