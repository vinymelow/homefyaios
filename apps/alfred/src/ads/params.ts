/**
 * Os parâmetros do dono que o E1 e o E2 leem de `limits` (ADR-047; D-18): nenhum tem valor inicial, então cada um chega `null` até ele o definir.
 * Uma leitura só para todos, e o mapeamento dos campos do E2 para o nome que o relatório mostra ("falta definir …").
 */
import type { LimitKey } from '@homefy/contracts';
import type { Queryable } from '@homefy/db';
import { E1_PARAM_KEY, type E1ParamName, type E1Params } from './e1';
import type { E2Field, E2Inputs } from './e2';

/** Os campos de economia do E2 que moram em `limits`; os outros vêm do produto. */
export const E2_LIMIT_KEY = {
  paymentFeeBps: 'ads.economics.payment_fee_bps',
  paymentFeeFixedCents: 'ads.economics.payment_fee_fixed_cents',
  returnsAllowanceBps: 'ads.economics.returns_allowance_bps',
  taxesBps: 'ads.economics.taxes_bps',
} as const satisfies Partial<Record<E2Field, LimitKey>>;

/** Como o relatório chama o que faltou ao E2: chave de `limits` ou campo do produto. */
export const E2_MISSING_NAME: Record<E2Field, string> = {
  priceCents: 'product.price',
  unitCostCents: 'product.unit_cost',
  shippingCostCents: 'product.shipping_cost',
  paymentFeeBps: E2_LIMIT_KEY.paymentFeeBps,
  paymentFeeFixedCents: E2_LIMIT_KEY.paymentFeeFixedCents,
  returnsAllowanceBps: E2_LIMIT_KEY.returnsAllowanceBps,
  taxesBps: E2_LIMIT_KEY.taxesBps,
};

export interface OwnerParams {
  e1: E1Params;
  economics: Pick<
    E2Inputs,
    'paymentFeeBps' | 'paymentFeeFixedCents' | 'returnsAllowanceBps' | 'taxesBps'
  >;
}

/** Lê todos os parâmetros de uma vez. Chave sem valor definido fica `null`. */
export async function readOwnerParams(db: Queryable): Promise<OwnerParams> {
  const keys: string[] = [...Object.values(E1_PARAM_KEY), ...Object.values(E2_LIMIT_KEY)];
  const { rows } = await db.query<{ key: string; value: string }>(
    'SELECT key, value::text AS value FROM limits WHERE key = ANY($1::text[])',
    [keys],
  );
  const byKey = new Map(rows.map((r) => [r.key, Number(r.value)]));
  const get = (key: string): number | null => byKey.get(key) ?? null;
  const e1 = Object.fromEntries(
    (Object.keys(E1_PARAM_KEY) as E1ParamName[]).map((name) => [name, get(E1_PARAM_KEY[name])]),
  ) as unknown as E1Params;
  return {
    e1,
    economics: {
      paymentFeeBps: get(E2_LIMIT_KEY.paymentFeeBps),
      paymentFeeFixedCents: get(E2_LIMIT_KEY.paymentFeeFixedCents),
      returnsAllowanceBps: get(E2_LIMIT_KEY.returnsAllowanceBps),
      taxesBps: get(E2_LIMIT_KEY.taxesBps),
    },
  };
}

/** As regras do E1 que ficam inativas SÓ por falta de parâmetro do dono (o relatório geral, sem olhar produto nenhum). */
export function rulesInactiveByParams(p: E1Params): { rule: string; missing: string[] }[] {
  const need = (names: E1ParamName[]): string[] =>
    names.filter((n) => p[n] === null).map((n) => E1_PARAM_KEY[n]);
  const rows: [string, E1ParamName[]][] = [
    ['kill.no_purchase', ['killNoPurchaseBps']],
    ['kill.cpa_over', ['killCpaOverBps', 'killCpaMinSpendBps']],
    [
      'learn.min_purchases',
      ['scaleCandidateCpaBps', 'scaleCandidateMinPurchases', 'scaleCandidateMinDays'],
    ],
    [
      'scale.step',
      [
        'scaleStepBps',
        'scaleMinHoursBetweenSteps',
        'trackingDivergenceMaxBps',
        'dailyAccountCapCents',
      ],
    ],
    ['fatigue.ctr_drop', ['fatigueCtrDropBps', 'fatigueMinImpressions']],
  ];
  return rows
    .map(([rule, names]) => ({ rule, missing: need(names) }))
    .filter((r) => r.missing.length > 0);
}
