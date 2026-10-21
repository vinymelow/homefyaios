/**
 * Semente comum dos testes do plano de anúncios (M6; ADR-047): a economia e os tetos do dono, a conta de anúncios e um produto em
 * AD_TEST_READY com criativos aprovados. Quem semeia é o administrador do banco; nada aqui toca a Meta.
 */
import { uuidv7 } from '@homefy/core';
import { INTAKE, seedProduct, submit, type Rig } from '../orchestrator/rig';
import { seedApprovedCreative } from './bench';

export const AD_ACCOUNT = 'act_1000000000001';

export const ECONOMICS = {
  'ads.economics.payment_fee_bps': 290,
  'ads.economics.payment_fee_fixed_cents': 30,
  'ads.economics.returns_allowance_bps': 300,
  'ads.economics.taxes_bps': 0,
};
export const CAPS = {
  'ads.target_cpa_ratio_bps': 7000,
  'ads.max_test_budget_per_concept_cents': 5000,
  'ads.test_window_days': 3,
  'ads.min_daily_budget_per_adset_cents': 1000,
  'ads.daily_spend_cap_cents': 4000,
  'ads.test_budget_breakeven_multiple': 3,
};

export async function setAdLimits(
  rig: Pick<Rig, 'admin'>,
  limits: Record<string, number>,
): Promise<void> {
  for (const [key, value] of Object.entries(limits)) {
    await rig.admin.query(
      `INSERT INTO limits (key, value, updated_by) VALUES ($1, $2, 'operator') ON CONFLICT (key) DO UPDATE SET value = EXCLUDED.value`,
      [key, value],
    );
  }
}

export async function clearAdLimits(rig: Pick<Rig, 'admin'>): Promise<void> {
  await rig.admin.query(`DELETE FROM limits WHERE key LIKE 'ads.%'`);
}

/** Uma conta de anúncios em dólar, ativa e ingerível (a única que o motor aceita). */
export async function seedAdAccount(rig: Pick<Rig, 'admin'>): Promise<void> {
  await rig.admin.query(
    `INSERT INTO ad_accounts (id, platform, external_id, name, currency, time_zone, state, spend_cap_cents, ingestible)
     VALUES ($1, 'meta', $2, 'Conta de teste', 'USD', 'America/Denver', 'active', NULL, true)
     ON CONFLICT (platform, external_id) DO UPDATE SET ingestible = true, state = 'active'`,
    [uuidv7(), AD_ACCOUNT],
  );
}

/** Um produto em AD_TEST_READY com envio, margem (preço 29,90; custo 6,40; frete 3,00) e, se pedido, dois criativos aprovados (c1 e c2). */
export async function readyForAds(
  rig: Rig,
  options: { creatives?: boolean } = {},
): Promise<{ productId: string }> {
  const productId = await seedProduct(rig, 'Escorredor de silicone');
  await rig.admin.query(
    `UPDATE products SET stage = 'AD_TEST_READY', price_cents = 2990, unit_cost_cents = 640, shipping_cost_cents = 300 WHERE id = $1`,
    [productId],
  );
  await submit(rig, productId, INTAKE);
  const briefId = uuidv7();
  await rig.admin.query(
    `INSERT INTO artifacts (id, product_id, kind, version, status, content, content_hash)
     VALUES ($1, $2, 'copy', 1, 'audited', '{}'::jsonb, $3)`,
    [briefId, productId, 'b'.repeat(64)],
  );
  if (options.creatives !== false) {
    for (const conceptId of ['c1', 'c2']) {
      await seedApprovedCreative(rig.admin, {
        productId,
        briefArtifactId: briefId,
        conceptId,
        hookId: 'h1',
      });
    }
  }
  return { productId };
}
