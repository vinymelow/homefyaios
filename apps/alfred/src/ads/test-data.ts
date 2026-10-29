/**
 * Os números da regra teste→escala vindos do banco (M12; ADR-055 §5; T-1210; espelha `insights/week-data.ts`): os parâmetros do corte de `limits`
 * e, para cada produto EM TESTE, o gasto, as compras, a receita, os dias com gasto e os dias decorridos, da última revisão de cada dia
 * (`metrics_daily` é só-acréscimo). Só leitura. Quem roda é o agendador (`scheduler_rw`, que lê `limits` e as métricas).
 *
 * Um produto está "em teste" quando tem ao menos um conjunto (`ad_entities`, `level='adset'`) ligado a ele com métricas e o estágio é
 * `AD_TEST_READY` ou `TESTING` (os veredictos `LEARN`/`KILLED` tiram-no da lista). "Dias decorridos" é o número de dias civis com métrica (sinal
 * real, não um temporizador): a janela é contada pelo que a plataforma JÁ reportou.
 */
import type { Queryable } from '@homefy/db';
import { TEST_SCALE_LIMIT_KEYS } from '@homefy/contracts/ads';
import type { TestCutoff, TestMeasured, TestParams } from './test-verdict';

/** Os estágios em que o motor ainda avalia o produto (os veredictos escrevem `LEARN`/`KILLED` e ele sai da lista). */
export const TEST_ELIGIBLE_STAGES = ['AD_TEST_READY', 'TESTING'] as const;

export interface ProductUnderTest {
  productId: string;
  title: string;
  stage: string;
  measured: TestMeasured;
}

/** Lê os quatro parâmetros do corte de uma vez; chave sem valor fica `null` (INV-011). */
export async function readTestParams(db: Queryable): Promise<TestParams> {
  const { rows } = await db.query<{ key: string; value: string }>(
    'SELECT key, value::text AS value FROM limits WHERE key = ANY($1::text[])',
    [[...TEST_SCALE_LIMIT_KEYS]],
  );
  const byKey = new Map(rows.map((r) => [r.key, Number(r.value)]));
  const get = (key: (typeof TEST_SCALE_LIMIT_KEYS)[number]): number | null =>
    byKey.has(key) ? (byKey.get(key) as number) : null;
  const metricRaw = get('ads.test_cutoff_metric');
  const valueRaw = get('ads.test_cutoff_value');
  const cutoff: TestCutoff | null =
    metricRaw === null || valueRaw === null
      ? null
      : { metric: metricRaw === 1 ? 'roas' : 'cpa', value: valueRaw };
  return {
    windowDays: get('ads.test_window_days'),
    dailyBudgetCents: get('ads.test_daily_budget_cents'),
    cutoff,
  };
}

interface Row {
  product_id: string;
  title: string;
  stage: string;
  spend_cents: string | null;
  purchases: string | null;
  revenue_cents: string | null;
  spend_days: string | null;
  elapsed_days: string | null;
}

/** Os produtos em teste e os seus números medidos (a última revisão de cada dia, só dias fechados para gasto/compra/receita). */
export async function readProductsUnderTest(db: Queryable): Promise<ProductUnderTest[]> {
  const { rows } = await db.query<Row>(
    `WITH latest AS (
       SELECT DISTINCT ON (m.entity_id, m.day_start)
              e.product_id, m.day_start, m.day_closed, m.spend_cents, m.purchases, m.revenue_cents
         FROM metrics_daily m
         JOIN ad_entities e ON e.id = m.entity_id
        WHERE e.level = 'adset' AND e.product_id IS NOT NULL
        ORDER BY m.entity_id, m.day_start, m.revision DESC
     ), per_product AS (
       SELECT product_id,
              COALESCE(sum(spend_cents) FILTER (WHERE day_closed), 0) AS spend_cents,
              COALESCE(sum(purchases) FILTER (WHERE day_closed), 0) AS purchases,
              COALESCE(sum(revenue_cents) FILTER (WHERE day_closed), 0) AS revenue_cents,
              count(DISTINCT day_start) FILTER (WHERE day_closed AND spend_cents > 0) AS spend_days,
              count(DISTINCT day_start) AS elapsed_days
         FROM latest GROUP BY product_id
     )
     SELECT p.id::text AS product_id, p.title, p.stage::text AS stage,
            pp.spend_cents::text, pp.purchases::text, pp.revenue_cents::text,
            pp.spend_days::text, pp.elapsed_days::text
       FROM per_product pp
       JOIN products p ON p.id = pp.product_id
      WHERE p.removed_at IS NULL AND p.stage = ANY($1::product_stage[])
      ORDER BY p.id`,
    [[...TEST_ELIGIBLE_STAGES]],
  );
  return rows.map((r) => ({
    productId: r.product_id,
    title: r.title,
    stage: r.stage,
    measured: {
      spendCents: Number(r.spend_cents ?? 0),
      purchases: Number(r.purchases ?? 0),
      revenueCents: Number(r.revenue_cents ?? 0),
      spendDays: Number(r.spend_days ?? 0),
      elapsedDays: Number(r.elapsed_days ?? 0),
    },
  }));
}
