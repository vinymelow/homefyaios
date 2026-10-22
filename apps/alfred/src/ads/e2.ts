/**
 * O E2, Motor de Margem (M6; ADR-047 ponto 6; Blueprint §9.1; skill `budget-envelope`): quanto cada pedido DEIXA depois de custo, frete, taxas,
 * reembolsos esperados e impostos, o CPA e o ROAS de equilíbrio e o envelope de orçamento de um teste. Função PURA em inteiros (INV-010): o
 * dinheiro é centavo, as taxas são pontos-base (1 bp = 0,01%), o ROAS sai em milésimos. Todo custo é arredondado PARA CIMA (a margem nunca
 * sai maior do que é).
 *
 * Regra de ouro (INV-011, Blueprint §9.1): faltou preço, custo ou qualquer taxa, o resultado é `missing` e NENHUM teste nasce. Nenhum valor é
 * inventado aqui: as taxas, os reembolsos e os impostos são parâmetros do dono, sem valor inicial.
 */

export interface E2Inputs {
  /** O preço de venda, em centavos (o espelho da Shopify). */
  priceCents: number | null;
  /** O custo do produto posto, em centavos. */
  unitCostCents: number | null;
  /** O frete até o cliente, em centavos. */
  shippingCostCents: number | null;
  /** A taxa do meio de pagamento, em pontos-base do preço (ex.: 290 = 2,9%). */
  paymentFeeBps: number | null;
  /** A parte fixa da taxa por pedido, em centavos (ex.: 30). */
  paymentFeeFixedCents: number | null;
  /** Reembolsos esperados, em pontos-base do preço. */
  returnsAllowanceBps: number | null;
  /** Impostos sobre a venda, em pontos-base do preço. */
  taxesBps: number | null;
}

export type E2Field = keyof E2Inputs;

/** O nome de cada campo como o dono o lê (a frase de "falta definir"). */
export const E2_FIELD_LABEL: Record<E2Field, string> = {
  priceCents: 'o preço',
  unitCostCents: 'o custo do produto',
  shippingCostCents: 'o frete',
  paymentFeeBps: 'a taxa do meio de pagamento',
  paymentFeeFixedCents: 'a parte fixa da taxa por pedido',
  returnsAllowanceBps: 'os reembolsos esperados',
  taxesBps: 'os impostos',
};

const FIELDS = Object.keys(E2_FIELD_LABEL) as E2Field[];

export type E2Result =
  /** Falta dado: nenhum teste nasce. */
  | { status: 'missing'; missing: E2Field[] }
  /** A venda não deixa nada (ou perde dinheiro) antes do anúncio: não há CPA que feche a conta. */
  | { status: 'no_margin'; contributionMarginCents: number; priceCents: number }
  | {
      status: 'ok';
      priceCents: number;
      /** O que sobra de UM pedido antes do anúncio. */
      contributionMarginCents: number;
      /** A margem em pontos-base do preço. */
      marginBps: number;
      /** O máximo que se pode pagar para ganhar um pedido sem perder dinheiro. */
      breakevenCpaCents: number;
      /** `preço ÷ margem`, em milésimos (1,623 = 1623; arredonda para cima). */
      breakevenRoasMilli: number;
    };

const isInt = (n: number | null): n is number => n !== null && Number.isSafeInteger(n) && n >= 0;

/** `ceil(cents × bps ÷ 10 000)`, em inteiros. */
export const bpsOfCents = (cents: number, bps: number): number => Math.ceil((cents * bps) / 10_000);

export function computeE2(input: E2Inputs): E2Result {
  const missing = FIELDS.filter((f) => !isInt(input[f]));
  if (missing.length > 0) return { status: 'missing', missing };
  const price = input.priceCents as number;
  if (price === 0) return { status: 'missing', missing: ['priceCents'] };
  const costs =
    (input.unitCostCents as number) +
    (input.shippingCostCents as number) +
    bpsOfCents(price, input.paymentFeeBps as number) +
    (input.paymentFeeFixedCents as number) +
    bpsOfCents(price, input.returnsAllowanceBps as number) +
    bpsOfCents(price, input.taxesBps as number);
  const margin = price - costs;
  if (margin <= 0)
    return { status: 'no_margin', contributionMarginCents: margin, priceCents: price };
  return {
    status: 'ok',
    priceCents: price,
    contributionMarginCents: margin,
    marginBps: Math.floor((margin * 10_000) / price),
    breakevenCpaCents: margin,
    breakevenRoasMilli: Math.ceil((price * 1_000) / margin),
  };
}

export interface EnvelopeInputs {
  /** A margem do E2 (tem de ser `ok`). */
  e2: Extract<E2Result, { status: 'ok' }>;
  /** A razão do CPA alvo sobre o de equilíbrio, em pontos-base (7000 = 0,7); `null` = o dono ainda não definiu. */
  targetCpaRatioBps: number | null;
  /** O teto de teste por conceito (`ads.max_test_budget_per_concept_cents`); `null` = indefinido. */
  maxTestBudgetPerConceptCapCents: number | null;
  /** Os dias da janela de teste; `null` = indefinido. */
  testWindowDays: number | null;
  /** O piso de orçamento diário por conjunto (`ads.min_daily_budget_per_adset_cents`); `null` = indefinido. */
  minDailyBudgetPerAdsetCents: number | null;
  /** O teto diário da conta (`ads.daily_spend_cap_cents`); `null` = indefinido. */
  dailyAccountCapCents: number | null;
  /** Quantos múltiplos do CPA de equilíbrio o teste pode gastar (Blueprint §9.3: 3); `null` = indefinido. */
  testBudgetBreakevenMultiple: number | null;
  /** O multiplicador sazonal do CPM em milésimos (1300 = 1,3); 1000 fora de temporada. */
  cpmMultiplierMilli: number;
}

export type EnvelopeField =
  | 'targetCpaRatioBps'
  | 'maxTestBudgetPerConceptCapCents'
  | 'testWindowDays'
  | 'minDailyBudgetPerAdsetCents'
  | 'dailyAccountCapCents'
  | 'testBudgetBreakevenMultiple';

export type EnvelopeResult =
  | { status: 'missing'; missing: EnvelopeField[] }
  | {
      status: 'ok';
      breakevenCpaCents: number;
      breakevenRoasMilli: number;
      targetCpaCents: number;
      maxTestBudgetPerConceptCents: number;
      /** `max ÷ janela`, em dólares inteiros PARA BAIXO (nunca passa do máximo do dono), mas nunca abaixo do piso do conjunto. */
      dailyPerConceptCents: number;
      dailyAccountCapCents: number;
      cpmMultiplierMilli: number;
      /** Na alta do CPM o CPA esperado sobe: se passa do equilíbrio, o teste não deve escalar (`peakExceedsBreakeven`). */
      expectedPeakCpaCents: number;
      peakExceedsBreakeven: boolean;
    };

/**
 * Dólares inteiros PARA BAIXO, em centavos. O máximo de teste por conceito é um TETO do dono: o orçamento diário vezes a janela do teste não pode
 * passar dele (arredondar para cima gastaria mais do que o dono autorizou, e a política `LIM-ADS-CONCEPT` negaria o plano).
 */
const wholeDollarsDown = (cents: number): number => Math.floor(cents / 100) * 100;

export function computeEnvelope(input: EnvelopeInputs): EnvelopeResult {
  const required: EnvelopeField[] = [
    'targetCpaRatioBps',
    'maxTestBudgetPerConceptCapCents',
    'testWindowDays',
    'minDailyBudgetPerAdsetCents',
    'dailyAccountCapCents',
    'testBudgetBreakevenMultiple',
  ];
  const missing = required.filter((f) => !isInt(input[f]));
  if (missing.length > 0) return { status: 'missing', missing };
  const { e2 } = input;
  const window = input.testWindowDays as number;
  if (window < 1) return { status: 'missing', missing: ['testWindowDays'] };
  const target = Math.floor((e2.breakevenCpaCents * (input.targetCpaRatioBps as number)) / 10_000);
  const maxTest = Math.min(
    input.maxTestBudgetPerConceptCapCents as number,
    e2.breakevenCpaCents * (input.testBudgetBreakevenMultiple as number),
  );
  const daily = Math.max(
    input.minDailyBudgetPerAdsetCents as number,
    wholeDollarsDown(Math.floor(maxTest / window)),
  );
  const peak = Math.ceil((target * input.cpmMultiplierMilli) / 1_000);
  return {
    status: 'ok',
    breakevenCpaCents: e2.breakevenCpaCents,
    breakevenRoasMilli: e2.breakevenRoasMilli,
    targetCpaCents: target,
    maxTestBudgetPerConceptCents: maxTest,
    dailyPerConceptCents: daily,
    dailyAccountCapCents: input.dailyAccountCapCents as number,
    cpmMultiplierMilli: input.cpmMultiplierMilli,
    expectedPeakCpaCents: peak,
    peakExceedsBreakeven: peak > e2.breakevenCpaCents,
  };
}

/** A soma dos orçamentos diários de um plano cabe no teto diário da conta? Devolve o que passou, para a frase do dono. */
export function planFitsAccountCap(
  dailyBudgetsCents: readonly number[],
  dailyAccountCapCents: number,
): { fits: boolean; totalCents: number; overCents: number } {
  const total = dailyBudgetsCents.reduce((sum, v) => sum + v, 0);
  return {
    fits: total <= dailyAccountCapCents,
    totalCents: total,
    overCents: Math.max(0, total - dailyAccountCapCents),
  };
}
