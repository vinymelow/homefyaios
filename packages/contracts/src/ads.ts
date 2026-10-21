/**
 * Anúncios em modo sombra (M6; ADR-047; IMPLEMENTATION.md §10.10): a conta, as entidades (campanha, conjunto, anúncio), as métricas do dia e o
 * vocabulário do E1. Tudo em inteiros: dinheiro em centavos de USD, razões em milésimos ou pontos-base, a data no fuso da conta (INV-010).
 *
 * Dois fatos pesam mais que o resto aqui e por isso estão no tipo: toda entidade de anúncio nasce `paused` (INV-006) e uma conta que não é em
 * dólar não é ingerida até o dono registrar a taxa (ADR-047 ponto 5).
 */
import { z } from 'zod';
import { IsoDate, IsoDateTime, NonNegativeCents, Platform, Uuid } from './primitives';

const strict = z.strictObject;

/** Só a Meta entra no M6; TikTok e Google ficam para depois de ela provar o ciclo (D-22). */
export const AD_PLATFORMS_ENABLED = ['meta'] as const satisfies readonly Platform[];

export const AD_LEVELS = ['campaign', 'adset', 'ad'] as const;
export const AdLevel = z.enum(AD_LEVELS);
export type AdLevel = z.infer<typeof AdLevel>;

/** O estado de uma entidade na plataforma. `unknown`: a plataforma devolveu um estado que o Alfred não conhece (nunca vira `active` por palpite). */
export const AD_ENTITY_STATUSES = ['paused', 'active', 'archived', 'unknown'] as const;
export const AdEntityStatus = z.enum(AD_ENTITY_STATUSES);
export type AdEntityStatus = z.infer<typeof AdEntityStatus>;

export const AD_ACCOUNT_STATES = ['active', 'disabled', 'unknown'] as const;
export const AdAccountState = z.enum(AD_ACCOUNT_STATES);

/** Moeda ISO 4217 e fuso IANA da conta; o dia de `metrics_daily` é o dia NESTE fuso (D-13). */
export const CurrencyCode = z.string().regex(/^[A-Z]{3}$/);
export const TimeZoneName = z.string().min(1).max(64);

export const AD_BASE_CURRENCY = 'USD';

export const AdAccount = strict({
  platform: Platform,
  /** O id da conta na plataforma (`act_...` na Meta). */
  externalId: z.string().min(1).max(64),
  name: z.string().min(1).max(200),
  currency: CurrencyCode,
  timeZone: TimeZoneName,
  state: AdAccountState,
  /** Teto de gasto da própria conta, em centavos da moeda dela, quando a plataforma o informa. */
  spendCapCents: NonNegativeCents.nullable(),
});
export type AdAccount = z.infer<typeof AdAccount>;

/** Uma conta só é ingerida se for em dólar ou se o dono registrou a taxa (parâmetro `ads.fx.<moeda>`). */
export const accountIngestible = (currency: string, fxRegistered: boolean): boolean =>
  currency === AD_BASE_CURRENCY || fxRegistered;

export const AdEntity = strict({
  platform: Platform,
  accountExternalId: z.string().min(1).max(64),
  level: AdLevel,
  externalId: z.string().min(1).max(64),
  /** O pai na plataforma: o conjunto de um anúncio, a campanha de um conjunto; `null` na campanha. */
  parentExternalId: z.string().min(1).max(64).nullable(),
  name: z.string().min(1).max(400),
  status: AdEntityStatus,
  /** Orçamento diário em centavos; só conjunto ou campanha têm (CBO), o anúncio não. */
  dailyBudgetCents: NonNegativeCents.nullable(),
});
export type AdEntity = z.infer<typeof AdEntity>;

/**
 * Uma linha de `metrics_daily`: uma entidade num dia FECHADO no fuso da conta. Chave: plataforma + entidade + dia. Tudo inteiro e não
 * negativo; `frequencyMilli` é a frequência × 1000 (1,42 = 1420). Recoleta de um dia fechado não duplica: a linha nova substitui só se vier
 * com `collectedAt` mais novo (o banco guarda as duas versões, só-acréscimo).
 */
export const MetricsDay = strict({
  platform: Platform,
  accountExternalId: z.string().min(1).max(64),
  level: AdLevel,
  externalId: z.string().min(1).max(64),
  date: IsoDate,
  spendCents: NonNegativeCents,
  impressions: z.number().int().min(0).safe(),
  clicks: z.number().int().min(0).safe(),
  addToCarts: z.number().int().min(0).safe(),
  checkouts: z.number().int().min(0).safe(),
  purchases: z.number().int().min(0).safe(),
  revenueCents: NonNegativeCents,
  frequencyMilli: z.number().int().min(0).safe(),
  /** Quando a coleta leu a plataforma (UTC). */
  collectedAt: IsoDateTime,
});
export type MetricsDay = z.infer<typeof MetricsDay>;

/** A máquina de estados do E1 (Blueprint §9.3; ADR-047 ponto 7). */
export const E1_STATES = [
  'TEST',
  'LEARN',
  'SCALE_CANDIDATE',
  'SCALE',
  'FATIGUE',
  'KILL',
  'PAUSED_STOCK',
] as const;
export const E1State = z.enum(E1_STATES);
export type E1State = z.infer<typeof E1State>;

/** As regras que o E1 sabe avaliar. Cada uma depende de parâmetros SEM valor inicial (D-18): faltou um, a regra fica inativa e o relatório diz qual. */
export const E1_RULES = [
  'kill.no_purchase',
  'kill.cpa_over',
  'learn.min_purchases',
  'scale.step',
  'scale.blocked_divergence',
  'fatigue.ctr_drop',
  'stock.paused',
] as const;
export const E1Rule = z.enum(E1_RULES);
export type E1Rule = z.infer<typeof E1Rule>;

/** O que o E1 teria feito. No M6 nunca é executado: vira um registro de sombra (ADR-047 ponto 1). */
export const SHADOW_ACTIONS = [
  'pause',
  'scale_up',
  'scale_hold',
  'request_creative',
  'promote',
  'check_tracking',
] as const;
export const ShadowAction = z.enum(SHADOW_ACTIONS);
export type ShadowAction = z.infer<typeof ShadowAction>;

/** A resposta do dono a um registro de sombra: concordo, não concordo, ou adiar (conta como "sem resposta" no relatório). */
export const SHADOW_ANSWERS = ['agree', 'disagree', 'defer'] as const;
export const ShadowAnswer = z.enum(SHADOW_ANSWERS);
export type ShadowAnswer = z.infer<typeof ShadowAnswer>;

/** O limiar que faltou: a regra inativa diz qual parâmetro de `limits` a destrava (chave do `limits.yaml`). */
export const AdLimitKey = z.string().regex(/^[a-z][a-z0-9_.]*$/);

export const ShadowRecord = strict({
  id: Uuid,
  rule: E1Rule,
  action: ShadowAction,
  platform: Platform,
  entityExternalId: z.string().min(1).max(64),
  level: AdLevel,
  productId: Uuid.nullable(),
  fromState: E1State,
  toState: E1State,
  /** Os números em que a regra se apoiou, todos inteiros, para o dono conferir. */
  facts: z.record(z.string(), z.number().int().safe()),
  /** Em português, curto: "Pausaria o conjunto: US$ 27,65 gastos, 0 compras." */
  summary: z.string().min(1).max(300),
  firedAt: IsoDateTime,
  answer: ShadowAnswer.nullable(),
  answeredAt: IsoDateTime.nullable(),
});
export type ShadowRecord = z.infer<typeof ShadowRecord>;

/** Uma regra que não pôde avaliar por falta de parâmetro (o relatório lista; INV-011). */
export const InactiveRule = strict({
  rule: E1Rule,
  missing: z.array(AdLimitKey).min(1),
});
export type InactiveRule = z.infer<typeof InactiveRule>;

/** `POST /api/products/:id/ads/plan`: o dono pede o plano de teste. A nota é dado, nunca instrução (INV-004). */
export const AdsPlanRequestBody = strict({
  note: z.string().trim().min(1).max(500).optional(),
});
export type AdsPlanRequestBody = z.infer<typeof AdsPlanRequestBody>;

export const AdsPlanRequestResponse = strict({
  productId: Uuid,
  /** O evento `ads.plan.requested` que abre a execução. */
  eventId: Uuid,
});
export type AdsPlanRequestResponse = z.infer<typeof AdsPlanRequestResponse>;
