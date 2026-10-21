/**
 * O serviço do E1 em modo sombra (M6; ADR-047 pontos 1 e 7; T-607): roda no `alfred-scheduler` logo depois de cada ingestão, monta a entrada
 * da máquina pura (`e1.ts`) a partir do banco e grava o que ela diz como REGISTRO DE SOMBRA (`ad_shadow_proposals`) e como eventos. NUNCA
 * executa nada: não tem conector, não cria proposta executável e não mexe em anúncio (ADR-047 ponto 1).
 *
 * Idempotente: o registro leva (regra, entidade, janela) únicos, então avaliar duas vezes no mesmo dia não duplica; o estado do conjunto
 * (`ad_entities.e1_state`) só muda quando muda.
 */
import { localDate, uuidv7 } from '@homefy/core';
import { appendEvent, withTransaction, type Pool, type Queryable } from '@homefy/db';
import { noopLogger, type Logger } from '../lib/logger';
import type { AdsConfig } from './config';
import { evaluateAdset, type E1Day, type E1Input, type E1Result } from './e1';
import { computeE2 } from './e2';
import { E2_MISSING_NAME, readOwnerParams, type OwnerParams } from './params';
import { isStale } from './freshness';

export interface E1Report {
  evaluated: number;
  /** Registros de sombra novos nesta passada. */
  recorded: number;
  results: {
    entityExternalId: string;
    state: E1Result['state'];
    inactive: E1Result['inactive'];
    held: E1Result['held'];
  }[];
}

interface AdsetRow {
  id: string;
  external_id: string;
  product_id: string | null;
  daily_budget_cents: string | null;
  e1_state: E1Input['previousState'];
  account_id: string;
  time_zone: string;
  last_metrics_at: Date | null;
}

export interface E1ShadowOptions {
  /** Pool do `scheduler_rw`. */
  pool: Pool;
  config: AdsConfig['ingest'];
  /** A divergência Shopify × Meta, em pontos-base, de um produto; `null` = ilegível (ainda não há ingestão de pedidos). */
  tracking?: (productId: string | null, db: Queryable) => Promise<number | null>;
  logger?: Logger;
  clock?: () => Date;
}

export class E1Shadow {
  readonly #pool: Pool;
  readonly #config: AdsConfig['ingest'];
  readonly #tracking: NonNullable<E1ShadowOptions['tracking']>;
  readonly #log: Logger;
  readonly #clock: () => Date;

  constructor(options: E1ShadowOptions) {
    this.#pool = options.pool;
    this.#config = options.config;
    // Sem a ingestão de pedidos da Shopify o rastreio é ilegível: sem dado, sem escala (Blueprint §9.4, INV-011).
    this.#tracking = options.tracking ?? (() => Promise.resolve(null));
    this.#log = options.logger ?? noopLogger;
    this.#clock = options.clock ?? (() => new Date());
  }

  async run(): Promise<E1Report> {
    const now = this.#clock();
    const params = await readOwnerParams(this.#pool);
    const { rows: adsets } = await this.#pool.query<AdsetRow>(
      `SELECT e.id, e.external_id, e.product_id, e.daily_budget_cents::text, e.e1_state, a.id AS account_id, a.time_zone, a.last_metrics_at
         FROM ad_entities e JOIN ad_accounts a ON a.id = e.account_id
        WHERE e.level = 'adset' AND e.status = 'active' AND a.ingestible
        ORDER BY e.external_id`,
    );
    const committedByAccount = new Map<string, number>();
    for (const r of adsets) {
      committedByAccount.set(
        r.account_id,
        (committedByAccount.get(r.account_id) ?? 0) + Number(r.daily_budget_cents ?? 0),
      );
    }

    const report: E1Report = { evaluated: 0, recorded: 0, results: [] };
    for (const row of adsets) {
      const input = await this.#input(
        row,
        params,
        committedByAccount.get(row.account_id) ?? 0,
        now,
      );
      const result = evaluateAdset(input);
      report.evaluated += 1;
      report.results.push({
        entityExternalId: row.external_id,
        state: result.state,
        inactive: result.inactive,
        held: result.held,
      });
      report.recorded += await this.#record(row, result);
    }
    this.#log.info(
      { avaliados: report.evaluated, registros: report.recorded },
      'E1 em sombra avaliou os conjuntos',
    );
    return report;
  }

  async #input(row: AdsetRow, owner: OwnerParams, committed: number, now: Date): Promise<E1Input> {
    const { rows: dayRows } = await this.#pool.query<{
      day_label: string;
      day_closed: boolean;
      spend_cents: string;
      impressions: string;
      clicks: string;
      purchases: string;
      revenue_cents: string;
      frequency_milli: number;
    }>(
      `SELECT DISTINCT ON (day_start) day_label, day_closed, spend_cents::text, impressions::text, clicks::text, purchases::text,
              revenue_cents::text, frequency_milli
         FROM metrics_daily WHERE entity_id = $1 ORDER BY day_start, revision DESC`,
      [row.id],
    );
    const days: E1Day[] = dayRows.map((d) => ({
      dayLabel: d.day_label,
      closed: d.day_closed,
      spendCents: Number(d.spend_cents),
      impressions: Number(d.impressions),
      clicks: Number(d.clicks),
      purchases: Number(d.purchases),
      revenueCents: Number(d.revenue_cents),
      frequencyMilli: d.frequency_milli,
    }));

    let breakeven: number | null = null;
    let marginMissing: string[] = [];
    let stockOk: boolean | null = null;
    if (row.product_id === null) {
      marginMissing = ['product.link'];
    } else {
      const { rows: p } = await this.#pool.query<{
        unit_cost_cents: string | null;
        shipping_cost_cents: string | null;
        price_cents: string | null;
        variant_price: string | null;
        stock: string | null;
        has_stock_data: boolean;
      }>(
        `SELECT p.unit_cost_cents::text, p.shipping_cost_cents::text, p.price_cents::text,
                (SELECT min(v.price_cents) FROM product_variants v WHERE v.product_id = p.id AND v.removed_at IS NULL)::text AS variant_price,
                (SELECT sum(v.inventory_qty) FROM product_variants v WHERE v.product_id = p.id AND v.removed_at IS NULL)::text AS stock,
                EXISTS (SELECT 1 FROM product_variants v WHERE v.product_id = p.id AND v.removed_at IS NULL AND v.inventory_qty IS NOT NULL) AS has_stock_data
           FROM products p WHERE p.id = $1`,
        [row.product_id],
      );
      const prod = p[0];
      if (prod !== undefined) {
        const num = (v: string | null): number | null => (v === null ? null : Number(v));
        const e2 = computeE2({
          priceCents: num(prod.price_cents) ?? num(prod.variant_price),
          unitCostCents: num(prod.unit_cost_cents),
          shippingCostCents: num(prod.shipping_cost_cents),
          ...owner.economics,
        });
        if (e2.status === 'ok') breakeven = e2.breakevenCpaCents;
        else if (e2.status === 'missing') marginMissing = e2.missing.map((f) => E2_MISSING_NAME[f]);
        else marginMissing = ['product.margin'];
        stockOk = prod.has_stock_data ? Number(prod.stock ?? 0) > 0 : null;
      }
    }

    const { rows: scale } = await this.#pool.query<{ last_at: Date | null; agreed: string }>(
      `SELECT max(fired_at) AS last_at, count(*) FILTER (WHERE answer = 'agree')::text AS agreed
         FROM ad_shadow_proposals WHERE entity_id = $1 AND rule = 'scale.step'`,
      [row.id],
    );
    const lastAt = scale[0]?.last_at ?? null;
    const minHours = owner.e1.scaleMinHoursBetweenSteps;
    return {
      budgetCents: row.daily_budget_cents === null ? null : Number(row.daily_budget_cents),
      previousState: row.e1_state,
      breakevenCpaCents: breakeven,
      marginMissing,
      stockOk,
      days,
      stale: isStale(row.last_metrics_at, now, this.#config.stale_after_minutes),
      trackingDivergenceBps: await this.#tracking(row.product_id, this.#pool),
      hoursSinceLastScaleStep:
        lastAt === null ? null : Math.floor((now.getTime() - lastAt.getTime()) / 3_600_000),
      agreedScaleSteps: Number(scale[0]?.agreed ?? 0),
      accountCommittedBudgetCents: committed,
      today: localDate(now, row.time_zone),
      stepBucket: minHours === null ? null : Math.floor(now.getTime() / (minHours * 3_600_000)),
      params: owner.e1,
    };
  }

  /** Grava o estado e os registros de sombra de um conjunto, com os eventos, numa transação. Devolve quantos registros eram novos. */
  async #record(row: AdsetRow, result: E1Result): Promise<number> {
    return withTransaction(this.#pool, async (tx) => {
      if (result.state !== row.e1_state) {
        await tx.query(`UPDATE ad_entities SET e1_state = $2, e1_state_at = now() WHERE id = $1`, [
          row.id,
          result.state,
        ]);
      }
      let recorded = 0;
      for (const f of result.firings) {
        const id = uuidv7();
        const { rows } = await tx.query<{ id: string }>(
          `INSERT INTO ad_shadow_proposals (id, rule, action, entity_id, product_id, from_state, to_state, facts, summary, window_key)
           VALUES ($1, $2, $3, $4, $5, $6, $7, $8::jsonb, $9, $10)
           ON CONFLICT (rule, entity_id, window_key) DO NOTHING RETURNING id`,
          [
            id,
            f.rule,
            f.action,
            row.id,
            row.product_id,
            row.e1_state ?? 'TEST',
            f.toState,
            JSON.stringify(f.facts),
            f.summary,
            f.windowKey,
          ],
        );
        if (rows[0] === undefined) continue;
        recorded += 1;
        const correlationId = uuidv7();
        await appendEvent(tx, {
          id: uuidv7(),
          type: 'ads.shadow.proposed',
          subjectType: 'ad_entity',
          subjectId: `meta:adset:${row.external_id}`,
          actor: 'system',
          correlationId,
          payload: {
            shadowId: id,
            rule: f.rule,
            action: f.action,
            level: 'adset',
            fromState: row.e1_state ?? 'TEST',
            toState: f.toState,
          },
        });
        await appendEvent(tx, {
          id: uuidv7(),
          type: 'rule.fired',
          subjectType: 'rule',
          subjectId: f.rule,
          actor: 'system',
          correlationId,
          payload: { rule: f.rule, entity: `meta:adset:${row.external_id}`, facts: f.facts },
        });
      }
      return recorded;
    });
  }
}
