/**
 * Contratos de anúncio (M6; ADR-047; IMPLEMENTATION.md §10.10): entidades e métricas em inteiros, a moeda que decide a ingestão e o
 * `AdTestPlan` do A7 com as regras que dão para conferir sem ler o conteúdo.
 */
import { describe, expect, it } from 'vitest';
import { AdTestPlan, planVerdict } from '../src/agents/ad-test-plan';
import {
  AD_BASE_CURRENCY,
  AdEntity,
  E1_RULES,
  E1_STATES,
  MetricsDay,
  ShadowRecord,
  accountIngestible,
} from '../src/ads';

const UUID = '0197a5c0-0000-7000-8000-0000000000c1';

describe('moeda da conta (ADR-047 ponto 5)', () => {
  it('só ingere conta em dólar, ou em outra moeda com a taxa registrada pelo dono', () => {
    expect(AD_BASE_CURRENCY).toBe('USD');
    expect(accountIngestible('USD', false)).toBe(true);
    expect(accountIngestible('EUR', false)).toBe(false);
    expect(accountIngestible('EUR', true)).toBe(true);
  });
});

describe('MetricsDay e AdEntity', () => {
  const day = {
    platform: 'meta',
    accountExternalId: 'act_1',
    level: 'adset',
    externalId: '120210000000001',
    date: '2026-10-20',
    spendCents: 2765,
    impressions: 41_200,
    clicks: 480,
    addToCarts: 31,
    checkouts: 12,
    purchases: 3,
    revenueCents: 8970,
    frequencyMilli: 1420,
    collectedAt: '2026-10-21T06:00:00Z',
  };

  it('aceita inteiros e recusa decimais e negativos (INV-010)', () => {
    expect(MetricsDay.safeParse(day).success).toBe(true);
    expect(MetricsDay.safeParse({ ...day, spendCents: 27.65 }).success).toBe(false);
    expect(MetricsDay.safeParse({ ...day, purchases: -1 }).success).toBe(false);
    expect(MetricsDay.safeParse({ ...day, frequencyMilli: 1.42 }).success).toBe(false);
    expect(MetricsDay.safeParse({ ...day, date: '20/10/2026' }).success).toBe(false);
  });

  it('a entidade tem estado e orçamento em centavos inteiros', () => {
    const adset = {
      platform: 'meta',
      accountExternalId: 'act_1',
      level: 'adset',
      externalId: '1',
      parentExternalId: '0',
      name: 'c1',
      status: 'paused',
      dailyBudgetCents: 1500,
    };
    expect(AdEntity.safeParse(adset).success).toBe(true);
    expect(AdEntity.safeParse({ ...adset, status: 'ACTIVE' }).success).toBe(false);
    expect(AdEntity.safeParse({ ...adset, dailyBudgetCents: 15.5 }).success).toBe(false);
  });
});

describe('máquina do E1', () => {
  it('tem os sete estados e as sete regras do desenho', () => {
    expect([...E1_STATES]).toEqual([
      'TEST',
      'LEARN',
      'SCALE_CANDIDATE',
      'SCALE',
      'FATIGUE',
      'KILL',
      'PAUSED_STOCK',
    ]);
    expect(E1_RULES).toHaveLength(7);
  });

  it('o registro de sombra guarda só inteiros nos fatos e uma frase curta', () => {
    const rec = {
      id: UUID,
      rule: 'kill.no_purchase',
      action: 'pause',
      platform: 'meta',
      entityExternalId: '1',
      level: 'adset',
      productId: null,
      fromState: 'TEST',
      toState: 'KILL',
      facts: { spendCents: 2765, purchases: 0 },
      summary: 'Pausaria o conjunto: US$ 27,65 gastos, 0 compras.',
      firedAt: '2026-10-21T06:00:00Z',
      answer: null,
      answeredAt: null,
    };
    expect(ShadowRecord.safeParse(rec).success).toBe(true);
    expect(ShadowRecord.safeParse({ ...rec, facts: { spendCents: 27.65 } }).success).toBe(false);
    expect(ShadowRecord.safeParse({ ...rec, rule: 'scale.invented' }).success).toBe(false);
  });
});

describe('AdTestPlan (a saída do A7)', () => {
  const ad = (n: number) => ({ name: `ad-${n}`, creative_ref: UUID, ai_label: true });
  const set = (n: number, budget = 1500) => ({
    concept_id: `c${n}`,
    name: `set-${n}`,
    ads: [ad(n * 10 + 1), ad(n * 10 + 2), ad(n * 10 + 3)],
    audience: 'broad_us_18plus',
    optimization: 'PURCHASE',
    daily_budget_cents: budget,
    start: '2026-10-25T08:00:00Z',
    end: '2026-10-28T08:00:00Z',
    success_criteria: 'CPA <= alvo com 2 compras',
    kill_criteria: 'Pausar se gasto >= limite sem compra',
    graduation_rule: 'Promover com a regra do dono',
  });
  const plan = () => ({
    envelope: {
      breakeven_cpa_cents: 1843,
      breakeven_roas_milli: 1623,
      target_cpa_cents: 1290,
      max_test_budget_per_concept_cents: 5000,
      daily_account_cap_cents: 4000,
      cpm_multiplier_milli: 1000,
      source: 'E2 + limits',
    },
    campaign_structure: {
      testing: { name: 'TEST', objective: 'OUTCOME_SALES', budget_mode: 'ABO', status: 'PAUSED' },
      scaling: { name: 'SCALE', objective: 'OUTCOME_SALES', budget_mode: 'CBO', status: 'PAUSED' },
    },
    ad_sets: [set(1), set(2)],
    warm_audience_plan: null,
    season_notes: [],
    risks: [],
    assumptions: ['verdict: provisional — teto do dono ainda em TODO'],
    owner_note: ['Gasto diário proposto: US$ 30,00 de US$ 40,00.', 'Aprovar até 24/10.'],
  });

  it('aceita um plano dentro do envelope e lê o veredito', () => {
    const parsed = AdTestPlan.parse(plan());
    expect(planVerdict(parsed)).toBe('provisional');
  });

  it('tudo nasce pausado: status ativo é recusado (INV-006)', () => {
    const p = plan();
    (p.campaign_structure.testing as { status: string }).status = 'ACTIVE';
    expect(AdTestPlan.safeParse(p).success).toBe(false);
  });

  it('um conceito por conjunto e nomes únicos', () => {
    const dupConcept = plan();
    dupConcept.ad_sets[1] = { ...set(2), concept_id: 'c1' };
    expect(AdTestPlan.safeParse(dupConcept).success).toBe(false);
    const dupName = plan();
    dupName.ad_sets[1] = { ...set(2), name: 'set-1' };
    expect(AdTestPlan.safeParse(dupName).success).toBe(false);
  });

  it('o conjunto não passa do máximo por conceito e a soma não passa do teto diário da conta', () => {
    const big = plan();
    big.ad_sets[0] = set(1, 5100);
    expect(AdTestPlan.safeParse(big).success).toBe(false);
    const over = plan();
    over.ad_sets = [set(1, 2500), set(2, 2500)];
    expect(AdTestPlan.safeParse(over).success).toBe(false);
  });

  it('o fim vem depois do início e assumptions[0] traz o veredito', () => {
    const backwards = plan();
    backwards.ad_sets[0] = { ...set(1), end: '2026-10-24T08:00:00Z' };
    expect(AdTestPlan.safeParse(backwards).success).toBe(false);
    const noVerdict = plan();
    noVerdict.assumptions = ['sem veredito'];
    expect(AdTestPlan.safeParse(noVerdict).success).toBe(false);
    expect(planVerdict({ assumptions: ['sem veredito'] })).toBeNull();
  });
});

describe('o pedido do plano de teste (T-608)', () => {
  it('a nota é opcional, aparada e limitada; chave estranha é recusada', async () => {
    const { AdsPlanRequestBody } = await import('../src/ads');
    expect(AdsPlanRequestBody.parse({})).toEqual({});
    expect(AdsPlanRequestBody.parse({ note: '  só o c1  ' })).toEqual({ note: 'só o c1' });
    expect(AdsPlanRequestBody.safeParse({ note: 'x'.repeat(501) }).success).toBe(false);
    expect(AdsPlanRequestBody.safeParse({ account: 'act_1' }).success).toBe(false);
  });
});
