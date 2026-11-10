/**
 * A conta do Research (A11; M14; ADR-057 §3; RECONCILIATION G-197): nota, eliminatórios, teste de saturação, economia da unidade e decisão.
 * Função pura e determinística, sem I/O: o MODELO relata fatos e portões de 1 a 5; quem calcula e decide é este arquivo.
 *
 * Dinheiro (INV-010): só inteiros em centavos de USD; taxas em pontos-base (1% = 100 bps). Arredondamento sempre CONTRA o negócio:
 *  - a taxa de pagamento e a reserva de devolução arredondam para CIMA (custo maior);
 *  - o `cpa_max` arredonda para BAIXO (teto menor de aquisição);
 *  - a margem é uma subtração de inteiros (sem arredondar).
 * Nenhum limite mora aqui: todos chegam em `ResearchThresholds`, lidos de `knowledge/ops/research.yaml` (o dono edita).
 */
import { applyBps, bps, cents, type Cents } from './money';

export const RESEARCH_GATES = [
  'demand',
  'market_gap',
  'supplier',
  'compliance',
  'creative_proof',
] as const;
export type ResearchGate = (typeof RESEARCH_GATES)[number];
export type ResearchGateScores = Readonly<Record<ResearchGate, number>>;

export const RESEARCH_DECISIONS = ['PROCEED', 'INVESTIGATE', 'STOP'] as const;
export type ResearchDecision = (typeof RESEARCH_DECISIONS)[number];

/** Por que um candidato para, qualquer que seja a nota. `saturation` é o teste da saturação (zera a lacuna de mercado). */
export const RESEARCH_KNOCKOUTS = [
  'compliance',
  'demand',
  'price_outside_band',
  'cpa_below_floor',
  'saturation',
] as const;
export type ResearchKnockout = (typeof RESEARCH_KNOCKOUTS)[number];

export interface ResearchThresholds {
  priceBandMinCents: number;
  priceBandMaxCents: number;
  /** `cpa_max = cpaRatioBps × margem` (5000 = metade da margem). */
  cpaRatioBps: number;
  cpaFloorCents: number;
  paymentFeeBps: number;
  returnsReserveBps: number;
  /** A regra de parada proposta para o teste: gastar tantas vezes o `cpa_max` sem compra. Quem decide o teste é o A7 e a política. */
  testStopMultiple: number;
  proceedMinScore: number;
  saturationLeaderActiveAds: number;
}

const GATE_MIN = 1;
const GATE_MAX = 5;

function gateValue(value: number, gate: string): number {
  if (!Number.isInteger(value) || value < GATE_MIN || value > GATE_MAX) {
    throw new RangeError(`portão ${gate}: esperado inteiro de 1 a 5, veio ${String(value)}`);
  }
  return value;
}

/** Nota = soma dos cinco portões × 4 (de 20 a 100). */
export function researchScore(gates: ResearchGateScores): number {
  return RESEARCH_GATES.reduce((sum, gate) => sum + gateValue(gates[gate], gate), 0) * 4;
}

export interface ReportedGate {
  score: number;
  /** Os ids das linhas de evidência que sustentam a nota do portão. */
  evidenceIds: readonly string[];
}

/**
 * O portão que conta: a nota relatada só vale se aponta ao menos UMA linha de evidência registrada para aquele mesmo portão.
 * Portão sem fato registrado vale 1 (o pior), como no pacote do dono.
 */
export function effectiveGates(
  reported: Readonly<Record<ResearchGate, ReportedGate>>,
  evidence: readonly { id: string; gate: string }[],
): Record<ResearchGate, number> {
  const out = {} as Record<ResearchGate, number>;
  for (const gate of RESEARCH_GATES) {
    const own = new Set(evidence.filter((row) => row.gate === gate).map((row) => row.id));
    const backed = reported[gate].evidenceIds.some((id) => own.has(id));
    out[gate] = backed ? gateValue(reported[gate].score, gate) : GATE_MIN;
  }
  return out;
}

export interface UnitEconomics {
  priceCents: Cents;
  paymentFeeCents: Cents;
  returnsReserveCents: Cents;
  marginCents: Cents;
  cpaMaxCents: Cents;
  /** Quanto o teste gasta sem compra antes da parada proposta (`testStopMultiple × cpa_max`). */
  testStopSpendCents: Cents;
}

/**
 * margem = preço − (custo do produto + frete + preço × taxa de pagamento + preço × reserva de devolução); cpa_max = razão × margem.
 * Exemplo do pacote: preço 6900, produto + frete 2448, taxa 3% = 207, devolução 5% = 345 → margem 3900, cpa_max 1950.
 */
export function unitEconomics(
  input: { priceCents: number; productCostCents: number; shippingCents: number },
  thresholds: ResearchThresholds,
): UnitEconomics {
  const price = cents(input.priceCents);
  if (price < 0 || input.productCostCents < 0 || input.shippingCents < 0) {
    throw new RangeError('preço, custo e frete não podem ser negativos');
  }
  const paymentFeeCents = applyBps(price, bps(thresholds.paymentFeeBps), 'ceil');
  const returnsReserveCents = applyBps(price, bps(thresholds.returnsReserveBps), 'ceil');
  const marginCents = cents(
    price -
      (cents(input.productCostCents) +
        cents(input.shippingCents) +
        paymentFeeCents +
        returnsReserveCents),
  );
  const cpaMaxCents =
    marginCents <= 0 ? cents(0) : applyBps(marginCents, bps(thresholds.cpaRatioBps), 'floor');
  return {
    priceCents: price,
    paymentFeeCents,
    returnsReserveCents,
    marginCents,
    cpaMaxCents,
    testStopSpendCents: cents(cpaMaxCents * thresholds.testStopMultiple),
  };
}

export interface EconomicsInput {
  /** O preço de venda dominante dos concorrentes; `null` = não observado. */
  competitorPriceCents: number | null;
  /** O kit que traz o preço para dentro da faixa, com nome; `null` = nenhum. */
  bundle: { name: string; priceCents: number } | null;
  /** O custo do que se vende (o kit, quando há um); `null` = desconhecido. */
  productCostCents: number | null;
  shippingCents: number | null;
}

export type EconomicsVerdict =
  | { status: 'unknown'; missing: readonly ('price' | 'cost')[] }
  | {
      status: 'ok' | 'fail';
      priceSource: 'competitor' | 'bundle';
      inBand: boolean;
      failures: readonly ('price_outside_band' | 'cpa_below_floor')[];
      unit: UnitEconomics | null;
    };

const inBand = (price: number, t: ResearchThresholds): boolean =>
  price >= t.priceBandMinCents && price <= t.priceBandMaxCents;

/**
 * A economia do candidato. O preço que vale é o do concorrente; fora da faixa, só um kit COM NOME e com preço dentro da faixa o salva.
 * Sem preço observado ou sem custo, o resultado é `unknown` (não reprova, mas também nunca deixa PROSSEGUIR).
 */
export function judgeEconomics(input: EconomicsInput, t: ResearchThresholds): EconomicsVerdict {
  const competitor = input.competitorPriceCents;
  const bundle = input.bundle && input.bundle.name.trim() !== '' ? input.bundle : null;
  if (competitor === null) return { status: 'unknown', missing: ['price'] };

  const competitorIn = inBand(competitor, t);
  const bundleIn = bundle !== null && inBand(bundle.priceCents, t);
  const priceSource = !competitorIn && bundleIn ? 'bundle' : 'competitor';
  const price = priceSource === 'bundle' && bundle ? bundle.priceCents : competitor;
  const priceOk = competitorIn || bundleIn;

  const costKnown = input.productCostCents !== null && input.shippingCents !== null;
  const unit = costKnown
    ? unitEconomics(
        {
          priceCents: price,
          productCostCents: input.productCostCents as number,
          shippingCents: input.shippingCents as number,
        },
        t,
      )
    : null;

  const failures: ('price_outside_band' | 'cpa_below_floor')[] = [];
  if (!priceOk) failures.push('price_outside_band');
  if (unit && unit.cpaMaxCents < t.cpaFloorCents) failures.push('cpa_below_floor');
  if (failures.length > 0) {
    return { status: 'fail', priceSource, inBand: priceOk, failures, unit };
  }
  if (!unit) return { status: 'unknown', missing: ['cost'] };
  return { status: 'ok', priceSource, inBand: true, failures: [], unit };
}

export type LeaderTrend = 'rising' | 'stable' | 'declining' | 'unknown';

export interface SaturationInput {
  leaderActiveAds: number | null;
  leaderTrend: LeaderTrend;
  /** Quantas hipóteses de lacuna sobreviveram ao mapa de ângulos (0 a 3). */
  survivingGapHypotheses: number;
}

/** Saturado: o líder passa do limite de anúncios ativos E está em queda E nenhuma hipótese de lacuna sobreviveu. */
export function isSaturated(input: SaturationInput, t: ResearchThresholds): boolean {
  return (
    input.leaderActiveAds !== null &&
    input.leaderActiveAds > t.saturationLeaderActiveAds &&
    input.leaderTrend === 'declining' &&
    input.survivingGapHypotheses === 0
  );
}

export interface ResearchInput {
  /** Os portões que contam (`effectiveGates`): sem evidência, 1. */
  gates: ResearchGateScores;
  economics: EconomicsInput;
  costStatus: 'estimated' | 'quoted';
  saturation: SaturationInput;
}

export interface ResearchVerdict {
  /** Os portões depois do teste de saturação (que zera a lacuna de mercado). */
  gates: Record<ResearchGate, number>;
  score: number;
  knockouts: ResearchKnockout[];
  saturated: boolean;
  economics: EconomicsVerdict;
  decision: ResearchDecision;
}

/**
 * A decisão. Ordem: saturação (lacuna = 1) → eliminatórios → nota mínima → pendências.
 *   PROCEED     nota ≥ mínimo, nenhum eliminatório, fornecedor ≥ 3, custo cotado e economia fechada;
 *   INVESTIGATE nota ≥ mínimo, nenhum eliminatório, mas algo pendente (fornecedor, custo estimado, preço ou custo desconhecido);
 *   STOP        o resto.
 */
export function decideResearch(input: ResearchInput, t: ResearchThresholds): ResearchVerdict {
  const gates = {} as Record<ResearchGate, number>;
  for (const gate of RESEARCH_GATES) gates[gate] = gateValue(input.gates[gate], gate);

  const saturated = isSaturated(input.saturation, t);
  if (saturated) gates.market_gap = GATE_MIN;

  const economics = judgeEconomics(input.economics, t);
  const knockouts: ResearchKnockout[] = [];
  if (gates.compliance === GATE_MIN) knockouts.push('compliance');
  if (gates.demand === GATE_MIN) knockouts.push('demand');
  if (economics.status === 'fail') knockouts.push(...economics.failures);
  if (saturated) knockouts.push('saturation');

  const score = researchScore(gates);
  let decision: ResearchDecision;
  if (knockouts.length > 0 || score < t.proceedMinScore) decision = 'STOP';
  else if (gates.supplier >= 3 && input.costStatus === 'quoted' && economics.status === 'ok') {
    decision = 'PROCEED';
  } else decision = 'INVESTIGATE';

  return { gates, score, knockouts, saturated, economics, decision };
}

/** Onde a conta do modelo diverge da do código (o código vence; quem chama registra a divergência, sem texto de fora). */
export function researchDivergence(
  model: { score: number; decision: string },
  verdict: Pick<ResearchVerdict, 'score' | 'decision'>,
): { score: boolean; decision: boolean; any: boolean } {
  const score = model.score !== verdict.score;
  const decision = model.decision !== verdict.decision;
  return { score, decision, any: score || decision };
}

// --- "Conte marcas, não páginas" ----------------------------------------------------------------------------------

/** Sufixos de dois níveis mais comuns e hospedagens de loja em que cada subdomínio é um dono diferente. Lista curta e fechada, sem rede. */
const TWO_LEVEL_SUFFIXES = new Set([
  'co.uk',
  'org.uk',
  'com.au',
  'net.au',
  'co.nz',
  'com.br',
  'com.mx',
  'co.jp',
  'co.in',
  'co.za',
  'com.sg',
  'myshopify.com',
  'shopifypreview.com',
  'mybigcommerce.com',
  'wixsite.com',
  'squarespace.com',
  'webflow.io',
  'carrd.co',
]);

/** O domínio registrável de uma URL (`https://www.loja.co.uk/p/x` → `loja.co.uk`), ou `null` se não for `http(s)` com host de nome. */
export function registrableDomain(rawUrl: string): string | null {
  let host: string;
  try {
    const url = new URL(rawUrl);
    if (url.protocol !== 'http:' && url.protocol !== 'https:') return null;
    host = url.hostname.toLowerCase().replace(/\.$/, '');
  } catch {
    return null;
  }
  if (host === '' || /^[\d.]+$/.test(host) || host.includes(':')) return null;
  const labels = host.split('.').filter((label) => label !== '');
  if (labels.length < 2) return null;
  const lastTwo = labels.slice(-2).join('.');
  if (labels.length >= 3 && TWO_LEVEL_SUFFIXES.has(lastTwo)) return labels.slice(-3).join('.');
  return lastTwo;
}

export interface AdvertiserPage {
  /** O nome da página que anuncia. */
  page: string;
  /** A página de destino do anúncio; `null` = não observada. */
  landingUrl: string | null;
}

export interface BrandGroup {
  domain: string;
  pages: string[];
}

/**
 * Agrupa anunciantes por domínio registrável da página de destino: o mesmo criativo em seis páginas com o mesmo destino é UMA marca.
 * Página sem destino legível não vira marca (não infla a demanda): fica em `unresolved`.
 */
export function countBrands(advertisers: readonly AdvertiserPage[]): {
  count: number;
  brands: BrandGroup[];
  unresolved: string[];
} {
  const byDomain = new Map<string, string[]>();
  const unresolved: string[] = [];
  for (const advertiser of advertisers) {
    const domain = advertiser.landingUrl ? registrableDomain(advertiser.landingUrl) : null;
    if (domain === null) {
      if (!unresolved.includes(advertiser.page)) unresolved.push(advertiser.page);
      continue;
    }
    const pages = byDomain.get(domain) ?? [];
    if (!pages.includes(advertiser.page)) pages.push(advertiser.page);
    byDomain.set(domain, pages);
  }
  const brands = [...byDomain.entries()]
    .map(([domain, pages]) => ({ domain, pages }))
    .sort((a, b) => b.pages.length - a.pages.length || a.domain.localeCompare(b.domain));
  return { count: brands.length, brands, unresolved };
}
