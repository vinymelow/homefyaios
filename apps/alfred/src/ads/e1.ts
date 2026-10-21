/**
 * O E1, Motor de Regras de Mídia, em MODO SOMBRA (M6; ADR-047 pontos 1 e 7; Blueprint §9.3 e §9.4): a máquina de estados que lê as métricas de um
 * conjunto de anúncios e diz o que FARIA. Função PURA em inteiros (INV-010): nada de relógio, banco ou rede aqui; o serviço (`e1-shadow.ts`) monta
 * a entrada e grava o resultado como registros de sombra. Nunca executa nada.
 *
 * Estados: TEST → LEARN → SCALE_CANDIDATE → SCALE → FATIGUE → KILL (+ PAUSED_STOCK). O estado sai dos fatos, na ordem: estoque, matar, fadiga,
 * candidato a escalar, aprendendo, teste.
 *
 * Nenhum limiar tem valor inicial (D-18: o dono não fixou número de corte nem de escala): cada um é parâmetro em `limits`. A regra cujo
 * parâmetro falta fica INATIVA e o resultado diz qual (`inactive`), em vez de usar um número inventado (INV-011). Dado velho, divergência de
 * rastreio acima do limite (ou ilegível), espera entre passos e teto da conta seguram a escala (`held`): sem dado, sem escala (Blueprint §9.4).
 */
import type { E1Rule, E1State, InactiveRule, ShadowAction } from '@homefy/contracts/ads';
import { formatUsd } from '../channels/format';

/** Os limiares do E1, todos `null` até o dono defini-los. */
export interface E1Params {
  /** Gasto, em pontos-base do CPA de equilíbrio, sem nenhuma compra, a partir do qual se mata (20000 = 2×). */
  killNoPurchaseBps: number | null;
  /** CPA, em pontos-base do de equilíbrio, acima do qual se mata (15000 = 1,5×)... */
  killCpaOverBps: number | null;
  /** ...depois de gastar ao menos isto, em pontos-base do de equilíbrio (30000 = 3×). */
  killCpaMinSpendBps: number | null;
  /** Candidato a escalar: CPA no máximo isto, em pontos-base do de equilíbrio (8000 = 0,8×)... */
  scaleCandidateCpaBps: number | null;
  /** ...com ao menos estas compras... */
  scaleCandidateMinPurchases: number | null;
  /** ...em ao menos estes dias com gasto. */
  scaleCandidateMinDays: number | null;
  /** O passo de escala, em pontos-base do orçamento (2000 = +20%). */
  scaleStepBps: number | null;
  /** A espera entre dois passos, em horas. */
  scaleMinHoursBetweenSteps: number | null;
  /** Fadiga: queda do CTR desde o pico, em pontos-base (3000 = 30%). */
  fatigueCtrDropBps: number | null;
  /** Fadiga: impressões mínimas de um dia para o CTR dele contar. */
  fatigueMinImpressions: number | null;
  /** Divergência máxima entre as compras da Shopify e as da Meta, em pontos-base (2500 = 25%). */
  trackingDivergenceMaxBps: number | null;
  /** O teto diário de verba da conta, em centavos de dólar: um passo de escala que o estoura não é proposto. */
  dailyAccountCapCents: number | null;
}

export type E1ParamName = keyof E1Params;

/** A chave de `limits` de cada limiar: é o que o relatório mostra quando uma regra fica inativa. */
export const E1_PARAM_KEY: Record<E1ParamName, string> = {
  killNoPurchaseBps: 'ads.rule.kill_no_purchase_bps',
  killCpaOverBps: 'ads.rule.kill_cpa_over_bps',
  killCpaMinSpendBps: 'ads.rule.kill_cpa_min_spend_bps',
  scaleCandidateCpaBps: 'ads.rule.scale_candidate_cpa_bps',
  scaleCandidateMinPurchases: 'ads.rule.scale_candidate_min_purchases',
  scaleCandidateMinDays: 'ads.rule.scale_candidate_min_days',
  scaleStepBps: 'ads.rule.scale_step_bps',
  scaleMinHoursBetweenSteps: 'ads.rule.scale_min_hours_between_steps',
  fatigueCtrDropBps: 'ads.rule.fatigue_ctr_drop_bps',
  fatigueMinImpressions: 'ads.rule.fatigue_min_impressions',
  trackingDivergenceMaxBps: 'ads.rule.tracking_divergence_max_bps',
  dailyAccountCapCents: 'ads.daily_spend_cap_cents',
};

/** Um dia de um conjunto, na última revisão. */
export interface E1Day {
  dayLabel: string;
  /** O dia já terminou no fuso da conta quando foi lido. Só dia fechado conta para matar, aprender e escalar. */
  closed: boolean;
  spendCents: number;
  impressions: number;
  clicks: number;
  purchases: number;
  revenueCents: number;
  frequencyMilli: number;
}

export interface E1Input {
  /** O conjunto está no ar? O E1 só avalia conjunto ativo; o chamador não chama os outros. */
  budgetCents: number | null;
  /** O estado de antes (o E1 só dispara na MUDANÇA de estado, para não repetir a mesma proposta a cada coleta). */
  previousState: E1State | null;
  /** O CPA de equilíbrio do produto, vindo do E2; `null` se faltou dado (então `marginMissing` diz o que faltou). */
  breakevenCpaCents: number | null;
  /** O que faltou para o E2 fechar a margem (campos do produto ou chaves de `limits`). */
  marginMissing: readonly string[];
  /** O produto tem estoque? `null` = o conjunto não está ligado a um produto conhecido. */
  stockOk: boolean | null;
  /** Os dias do conjunto, do mais antigo ao mais novo. */
  days: readonly E1Day[];
  /** A última coleta de métricas é velha demais (ver `freshness.ts`)? Então nenhum passo de escala. */
  stale: boolean;
  /** Divergência entre as compras da Shopify e as da Meta, em pontos-base; `null` = ilegível (sem pedidos para comparar). */
  trackingDivergenceBps: number | null;
  /** Quantas horas desde o último passo de escala proposto para este conjunto; `null` = nunca. */
  hoursSinceLastScaleStep: number | null;
  /** Quantos passos de escala o dono já aprovou para este conjunto (mudam o estado de candidato para SCALE). */
  agreedScaleSteps: number;
  /** A soma das verbas diárias dos conjuntos ativos da conta, em centavos de dólar (o que ela já se comprometeu a gastar por dia). */
  accountCommittedBudgetCents: number;
  /** `AAAA-MM-DD` do instante da avaliação, no fuso da conta: a chave de idempotência dos disparos. */
  today: string;
  /** A janela de espera entre passos como balde de tempo, para a chave dos passos de escala. */
  stepBucket: number | null;
  params: E1Params;
}

export interface Firing {
  rule: E1Rule;
  action: ShadowAction;
  toState: E1State;
  /** Chave de idempotência junto de (regra, entidade): a mesma regra na mesma janela não dispara duas vezes. */
  windowKey: string;
  /** Os números em que a regra se apoiou, todos inteiros. */
  facts: Record<string, number>;
  /** Português, uma linha: o que o E1 faria e por quê. */
  summary: string;
}

/** Por que a escala ficou parada mesmo com o conjunto candidato (não é parâmetro faltando: é dado ou cadência). */
export type HeldReason =
  | 'stale_data'
  | 'tracking_unreadable'
  | 'tracking_diverges'
  | 'cooldown'
  | 'cap_reached'
  | 'no_budget';

export interface E1Result {
  state: E1State;
  firings: Firing[];
  inactive: InactiveRule[];
  held: HeldReason[];
}

export interface Totals {
  spendCents: number;
  purchases: number;
  impressions: number;
  clicks: number;
  revenueCents: number;
  /** Dias fechados com gasto. */
  spendDays: number;
}

export function totalsOf(days: readonly E1Day[]): Totals {
  const closed = days.filter((d) => d.closed);
  return {
    spendCents: closed.reduce((s, d) => s + d.spendCents, 0),
    purchases: closed.reduce((s, d) => s + d.purchases, 0),
    impressions: closed.reduce((s, d) => s + d.impressions, 0),
    clicks: closed.reduce((s, d) => s + d.clicks, 0),
    revenueCents: closed.reduce((s, d) => s + d.revenueCents, 0),
    spendDays: closed.filter((d) => d.spendCents > 0).length,
  };
}

/** `⌈a ÷ b⌉` em inteiros. */
const ceilDiv = (a: number, b: number): number => Math.floor((a + b - 1) / b);
/** `⌈cents × bps ÷ 10 000⌉`: todo limite de dinheiro arredonda para cima. */
const ofBps = (cents: number, bps: number): number => ceilDiv(cents * bps, 10_000);
/** CTR em pontos-base (cliques ÷ impressões), arredondado para baixo. */
const ctrBps = (clicks: number, impressions: number): number =>
  impressions === 0 ? 0 : Math.floor((clicks * 10_000) / impressions);

const inactive = (rule: E1Rule, names: readonly E1ParamName[]): InactiveRule => ({
  rule,
  missing: names.map((n) => E1_PARAM_KEY[n]),
});

/** Os parâmetros da lista que ainda são `null`. */
const lacking = (params: E1Params, names: readonly E1ParamName[]): E1ParamName[] =>
  names.filter((n) => params[n] === null);

export function evaluateAdset(input: E1Input): E1Result {
  const { params, days } = input;
  const firings: Firing[] = [];
  const inactives: InactiveRule[] = [];
  const held: HeldReason[] = [];
  const totals = totalsOf(days);
  const changed = (to: E1State): boolean => input.previousState !== to;

  // 1. Estoque: produto sem estoque com anúncio no ar. Não depende de limiar nenhum, então é sempre ativa.
  if (input.stockOk === false) {
    if (changed('PAUSED_STOCK')) {
      firings.push({
        rule: 'stock.paused',
        action: 'pause',
        toState: 'PAUSED_STOCK',
        windowKey: `stock:${input.today}`,
        facts: { stockOk: 0, spendCents: totals.spendCents },
        summary: 'Pausaria o conjunto: o produto está sem estoque.',
      });
    }
    return { state: 'PAUSED_STOCK', firings, inactive: inactives, held };
  }

  // 2. Matar. Precisa do CPA de equilíbrio (E2) e dos limiares do dono.
  const be = input.breakevenCpaCents;
  const marginRules: E1Rule[] = [
    'kill.no_purchase',
    'kill.cpa_over',
    'learn.min_purchases',
    'scale.step',
  ];
  if (be === null) {
    for (const rule of marginRules) inactives.push({ rule, missing: [...input.marginMissing] });
  }

  let killed = false;
  if (be !== null) {
    const noPurchaseLack = lacking(params, ['killNoPurchaseBps']);
    if (noPurchaseLack.length > 0) {
      inactives.push(inactive('kill.no_purchase', noPurchaseLack));
    } else {
      const limit = ofBps(be, params.killNoPurchaseBps as number);
      if (totals.purchases === 0 && totals.spendCents >= limit) {
        killed = true;
        if (changed('KILL')) {
          firings.push({
            rule: 'kill.no_purchase',
            action: 'pause',
            toState: 'KILL',
            windowKey: `kill:${input.today}`,
            facts: {
              spendCents: totals.spendCents,
              purchases: 0,
              limitCents: limit,
              breakevenCpaCents: be,
            },
            summary: `Pausaria o conjunto: ${formatUsd(totals.spendCents)} gastos e nenhuma compra (limite ${formatUsd(limit)}).`,
          });
        }
      }
    }

    const cpaLack = lacking(params, ['killCpaOverBps', 'killCpaMinSpendBps']);
    if (cpaLack.length > 0) {
      inactives.push(inactive('kill.cpa_over', cpaLack));
    } else if (!killed && totals.purchases > 0) {
      const minSpend = ofBps(be, params.killCpaMinSpendBps as number);
      const cpa = ceilDiv(totals.spendCents, totals.purchases);
      const limit = ofBps(be, params.killCpaOverBps as number);
      if (totals.spendCents >= minSpend && cpa > limit) {
        killed = true;
        if (changed('KILL')) {
          firings.push({
            rule: 'kill.cpa_over',
            action: 'pause',
            toState: 'KILL',
            windowKey: `kill:${input.today}`,
            facts: {
              spendCents: totals.spendCents,
              purchases: totals.purchases,
              cpaCents: cpa,
              limitCents: limit,
              breakevenCpaCents: be,
            },
            summary: `Pausaria o conjunto: o CPA de ${formatUsd(cpa)} passa do limite de ${formatUsd(limit)} depois de ${formatUsd(totals.spendCents)} gastos.`,
          });
        }
      }
    }
  }
  if (killed) return { state: 'KILL', firings, inactive: inactives, held };

  // 3. Fadiga: o CTR cai desde o pico e a frequência sobe. Pede criativo novo ao A6; nunca mexe em orçamento.
  const fatigueLack = lacking(params, ['fatigueCtrDropBps', 'fatigueMinImpressions']);
  let fatigued = false;
  if (fatigueLack.length > 0) {
    inactives.push(inactive('fatigue.ctr_drop', fatigueLack));
  } else {
    const minImpressions = params.fatigueMinImpressions as number;
    const counted = days.filter((d) => d.closed && d.impressions >= minImpressions);
    if (counted.length >= 2) {
      const ctrs = counted.map((d) => ctrBps(d.clicks, d.impressions));
      const peakCtr = Math.max(...ctrs);
      const peakIndex = ctrs.indexOf(peakCtr);
      const last = counted[counted.length - 1] as E1Day;
      const lastCtr = ctrs[ctrs.length - 1] as number;
      const floor = Math.floor(
        (peakCtr * (10_000 - (params.fatigueCtrDropBps as number))) / 10_000,
      );
      const peakFrequency = (counted[peakIndex] as E1Day).frequencyMilli;
      if (
        peakIndex < counted.length - 1 &&
        lastCtr <= floor &&
        last.frequencyMilli > peakFrequency
      ) {
        fatigued = true;
        if (changed('FATIGUE')) {
          firings.push({
            rule: 'fatigue.ctr_drop',
            action: 'request_creative',
            toState: 'FATIGUE',
            windowKey: `fatigue:${input.today}`,
            facts: {
              peakCtrBps: peakCtr,
              lastCtrBps: lastCtr,
              peakFrequencyMilli: peakFrequency,
              lastFrequencyMilli: last.frequencyMilli,
            },
            summary: 'Pediria criativo novo: o CTR caiu desde o pico e a frequência subiu.',
          });
        }
      }
    }
  }
  if (fatigued) return { state: 'FATIGUE', firings, inactive: inactives, held };

  // 4. Candidato a escalar e o passo de escala. Sem margem, sem escala.
  let state: E1State = days.some((d) => d.spendCents > 0) ? 'LEARN' : 'TEST';
  if (be !== null) {
    const candLack = lacking(params, [
      'scaleCandidateCpaBps',
      'scaleCandidateMinPurchases',
      'scaleCandidateMinDays',
    ]);
    if (candLack.length > 0) {
      inactives.push(inactive('learn.min_purchases', candLack));
    } else if (totals.purchases > 0) {
      const cpa = ceilDiv(totals.spendCents, totals.purchases);
      const limit = Math.floor((be * (params.scaleCandidateCpaBps as number)) / 10_000);
      const isCandidate =
        totals.purchases >= (params.scaleCandidateMinPurchases as number) &&
        totals.spendDays >= (params.scaleCandidateMinDays as number) &&
        cpa <= limit;
      if (isCandidate) {
        state = input.agreedScaleSteps > 0 ? 'SCALE' : 'SCALE_CANDIDATE';
        if (changed('SCALE_CANDIDATE') && changed('SCALE')) {
          firings.push({
            rule: 'learn.min_purchases',
            action: 'promote',
            toState: state,
            windowKey: `candidate:${input.today}`,
            facts: {
              spendCents: totals.spendCents,
              purchases: totals.purchases,
              spendDays: totals.spendDays,
              cpaCents: cpa,
              limitCents: limit,
              breakevenCpaCents: be,
            },
            summary: `Marcaria como candidato a escalar: CPA de ${formatUsd(cpa)} com ${totals.purchases} compras em ${totals.spendDays} dias.`,
          });
        }
      }
    }
  }

  if (state === 'SCALE_CANDIDATE' || state === 'SCALE') {
    scaleStep(input, totals, firings, inactives, held, state);
  }
  return { state, firings, inactive: inactives, held };
}

/** O passo de escala: só com dado fresco, rastreio conferido e dentro do limite, cadência respeitada e a conta abaixo do teto. */
function scaleStep(
  input: E1Input,
  totals: Totals,
  firings: Firing[],
  inactives: InactiveRule[],
  held: HeldReason[],
  state: E1State,
): void {
  const { params } = input;
  const lack = lacking(params, [
    'scaleStepBps',
    'scaleMinHoursBetweenSteps',
    'trackingDivergenceMaxBps',
  ]);
  if (lack.length > 0) {
    inactives.push(inactive('scale.step', lack));
    return;
  }
  if (input.stale) {
    held.push('stale_data');
    return;
  }
  if (input.trackingDivergenceBps === null) {
    held.push('tracking_unreadable');
    return;
  }
  const max = params.trackingDivergenceMaxBps as number;
  if (input.trackingDivergenceBps > max) {
    held.push('tracking_diverges');
    firings.push({
      rule: 'scale.blocked_divergence',
      action: 'check_tracking',
      toState: state,
      windowKey: `divergence:${input.today}`,
      facts: { divergenceBps: input.trackingDivergenceBps, limitBps: max },
      summary:
        'Não escalaria: as compras da Shopify e da Meta divergem acima do limite. Pediria conferir o rastreio.',
    });
    return;
  }
  if (input.budgetCents === null || input.budgetCents <= 0) {
    held.push('no_budget');
    return;
  }
  const minHours = params.scaleMinHoursBetweenSteps as number;
  if (input.hoursSinceLastScaleStep !== null && input.hoursSinceLastScaleStep < minHours) {
    held.push('cooldown');
    return;
  }
  const step = params.scaleStepBps as number;
  const to = ofBps(input.budgetCents, 10_000 + step);
  // Teto global (Blueprint §9.3): se o passo faria a verba diária da conta passar do teto, a conta só pode receber pausas.
  if (
    input.accountCommittedBudgetCents + (to - input.budgetCents) >
    (params.dailyAccountCapCents as number)
  ) {
    held.push('cap_reached');
    return;
  }
  firings.push({
    rule: 'scale.step',
    action: 'scale_up',
    toState: state,
    windowKey: `step:${input.stepBucket ?? input.today}`,
    facts: {
      fromBudgetCents: input.budgetCents,
      toBudgetCents: to,
      stepBps: step,
      purchases: totals.purchases,
    },
    summary: `Aumentaria a verba diária de ${formatUsd(input.budgetCents)} para ${formatUsd(to)} (+${Math.floor(step / 100)}%).`,
  });
}
