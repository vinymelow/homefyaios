/**
 * Anúncios em modo sombra (M6; ADR-047; IMPLEMENTATION.md §10.10): a conta, as entidades (campanha, conjunto, anúncio), as métricas do dia e o
 * vocabulário do E1. Tudo em inteiros: dinheiro em centavos de USD, razões em milésimos ou pontos-base, a data no fuso da conta (INV-010).
 *
 * Dois fatos pesam mais que o resto aqui e por isso estão no tipo: toda entidade de anúncio nasce `paused` (INV-006) e uma conta que não é em
 * dólar não é ingerida até o dono registrar a taxa (ADR-047 ponto 5).
 */
import { z } from 'zod';
import { IsoDate, IsoDateTime, NonNegativeCents, Platform, ProductStage, Uuid } from './primitives';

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

/**
 * A regra teste→escala (M12; ADR-055 §5; T-1210): o veredicto de um produto EM TESTE, lido da janela de métricas contra o corte do dono.
 * `SCALE_CANDIDATE` passou (vira `LEARN`), `PAUSE_AND_NEXT` falhou (vira `KILLED` e propõe o próximo candidato da descoberta), `KEEP_TESTING`
 * ainda não decide (prazo aberto ou dado insuficiente). Sem os três parâmetros do corte NENHUM veredicto sai e o dono recebe o cartão.
 */
export const TEST_VERDICTS = ['SCALE_CANDIDATE', 'PAUSE_AND_NEXT', 'KEEP_TESTING'] as const;
export const TestVerdict = z.enum(TEST_VERDICTS);
export type TestVerdict = z.infer<typeof TestVerdict>;

/** Por que o motor não decidiu (`KEEP_TESTING`) ou não emitiu veredicto. */
export const TEST_VERDICT_REASONS = [
  'params_missing', // os três parâmetros do corte não estão definidos (nenhum veredicto; abre o cartão)
  'window_open', // a janela de teste ainda não passou
  'insufficient_data', // sem ao menos um dia fechado com gasto
] as const;
export const TestVerdictReason = z.enum(TEST_VERDICT_REASONS);
export type TestVerdictReason = z.infer<typeof TestVerdictReason>;

/** O corte do teste decide por CPA (alvo máximo, em centavos) ou por ROAS (razão mínima). */
export const TEST_CUTOFF_METRICS = ['cpa', 'roas'] as const;
export const TestCutoffMetric = z.enum(TEST_CUTOFF_METRICS);
export type TestCutoffMetric = z.infer<typeof TestCutoffMetric>;

/**
 * As chaves de `limits` da regra teste→escala, definidas pelo dono com a passkey (ADR-055 §5; RECONCILIATION G-192). Nenhuma tem valor inicial:
 * sem as TRÊS (`ads.test_cutoff` é o par metric+value), nenhum veredicto sai. O corte, conceitualmente um objeto `{metric, value}`, mora em DUAS
 * chaves numéricas porque a tabela `limits` guarda um número por chave: `ads.test_cutoff_metric` (0 = CPA, 1 = ROAS) e `ads.test_cutoff_value`
 * (centavos quando CPA; razão em milésimos quando ROAS, 2000 = 2,0×).
 */
export const TEST_SCALE_LIMIT_KEYS = [
  'ads.test_window_days',
  'ads.test_daily_budget_cents',
  'ads.test_cutoff_metric',
  'ads.test_cutoff_value',
] as const;
export type TestScaleLimitKey = (typeof TEST_SCALE_LIMIT_KEYS)[number];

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

// --- A tela Anúncios (M6, T-610; ADR-047 ponto 10) --------------------------------------------------------------------
// Só leitura (mais a resposta ao registro de sombra). Tudo inteiro: dinheiro em centavos de USD, razões em milésimos ou pontos-base.

const Count = z.number().int().min(0).safe();

/** A conta de anúncios e a defasagem do dado: o dono vê quando a plataforma foi lida pela última vez e se o dado já está velho. */
export const AdsAccountView = strict({
  platform: Platform,
  externalId: z.string().min(1).max(64),
  name: z.string().min(1).max(200),
  currency: CurrencyCode,
  state: AdAccountState,
  /** Falso: conta fora do dólar sem a taxa do dono (ADR-047 ponto 5); nada dela é lido. */
  ingestible: z.boolean(),
  lastMetricsAt: IsoDateTime.nullable(),
  /** Minutos desde a última coleta, pelo relógio da API; `null` se nunca coletou. */
  metricsAgeMinutes: Count.nullable(),
  /** O dado passou do prazo de dado velho (`knowledge/ops/ads.yaml`): o E1 não propõe escala com ele (INV-011). */
  stale: z.boolean(),
});
export type AdsAccountView = z.infer<typeof AdsAccountView>;

/** Os números de uma entidade (ou de um produto) na janela: a soma dos dias FECHADOS e abertos mais recentes, na última revisão de cada dia. */
export const AdsMetricsTotals = strict({
  days: Count,
  /** O dia mais novo com número (`AAAA-MM-DD`, no fuso da conta). */
  lastDay: IsoDate.nullable(),
  spendCents: NonNegativeCents,
  impressions: Count,
  clicks: Count,
  addToCarts: Count,
  purchases: Count,
  revenueCents: NonNegativeCents,
  /** Custo por compra em centavos (arredondado para cima); `null` sem compras. */
  cpaCents: NonNegativeCents.nullable(),
  /** Receita ÷ gasto em milésimos (2,8 = 2800); `null` sem gasto. */
  roasMilli: Count.nullable(),
  /** Cliques ÷ impressões em pontos-base; `null` sem impressões. */
  ctrBps: Count.nullable(),
  /** A frequência do dia mais novo, ×1000. */
  frequencyMilli: Count.nullable(),
});
export type AdsMetricsTotals = z.infer<typeof AdsMetricsTotals>;

export const AdsEntityView = strict({
  id: Uuid,
  platform: Platform,
  level: AdLevel,
  externalId: z.string().min(1).max(64),
  parentExternalId: z.string().min(1).max(64).nullable(),
  name: z.string().min(1).max(400),
  status: AdEntityStatus,
  dailyBudgetCents: NonNegativeCents.nullable(),
  e1State: E1State.nullable(),
  metrics: AdsMetricsTotals,
});
export type AdsEntityView = z.infer<typeof AdsEntityView>;

export const AdsLastShadow = strict({
  rule: E1Rule,
  action: ShadowAction,
  summary: z.string().min(1).max(300),
  firedAt: IsoDateTime,
  answer: ShadowAnswer.nullable(),
});

/** Uma linha da tabela por produto: o que o dono lê de relance (ADR-047 ponto 10). */
export const AdsProductRow = strict({
  productId: Uuid,
  title: z.string(),
  stage: ProductStage,
  campaigns: Count,
  adsets: Count,
  ads: Count,
  active: Count,
  paused: Count,
  /** O pior estado do E1 entre os conjuntos do produto (`null` até a primeira avaliação). */
  e1State: E1State.nullable(),
  metrics: AdsMetricsTotals,
  /** O CPA de equilíbrio do E2; `null` se o E2 não fecha (a frase de "falta definir" vem no detalhe). */
  breakevenCpaCents: NonNegativeCents.nullable(),
  lastShadow: AdsLastShadow.nullable(),
  /** Registros de sombra deste produto ainda sem resposta (ou adiados). */
  openShadow: Count,
});
export type AdsProductRow = z.infer<typeof AdsProductRow>;

export const AdsOverview = strict({
  /** Agora, pelo relógio da API: a tela mostra a defasagem contra este instante. */
  asOf: IsoDateTime,
  /** Quantos dias entram em cada soma. */
  windowDays: z.number().int().min(1).max(30),
  accounts: z.array(AdsAccountView),
  products: z.array(AdsProductRow),
  shadow: strict({ open: Count, answered: Count }),
});
export type AdsOverview = z.infer<typeof AdsOverview>;

export const AdsProductDetail = strict({
  productId: Uuid,
  title: z.string(),
  stage: ProductStage,
  asOf: IsoDateTime,
  windowDays: z.number().int().min(1).max(30),
  breakevenCpaCents: NonNegativeCents.nullable(),
  /** Se o E2 não fecha, o que falta (chaves de `limits` ou campos do produto). */
  missing: z.array(z.string().min(1).max(120)),
  entities: z.array(AdsEntityView),
  shadow: z.array(ShadowRecord),
});
export type AdsProductDetail = z.infer<typeof AdsProductDetail>;

export const ShadowListResponse = strict({ items: z.array(ShadowRecord) });
export type ShadowListResponse = z.infer<typeof ShadowListResponse>;

/** `POST /api/ads/shadow/:id/answer`. `agree` e `disagree` são definitivas; `defer` ainda pode virar uma delas. */
export const ShadowAnswerBody = strict({ answer: ShadowAnswer });
export type ShadowAnswerBody = z.infer<typeof ShadowAnswerBody>;

export const ShadowReportRow = strict({
  rule: E1Rule,
  fired: Count,
  agree: Count,
  disagree: Count,
  /** Adiados e ainda sem resposta: contam como "sem resposta" no relatório. */
  unanswered: Count,
  /** Concordo ÷ (concordo + não concordo) em pontos-base; `null` sem nenhuma resposta definitiva. */
  agreementBps: Count.nullable(),
});
export type ShadowReportRow = z.infer<typeof ShadowReportRow>;

/**
 * O relatório de concordância (ADR-047 pontos 1 e 12): o instrumento que dá ao dono os números de corte e de escala. Por regra, quantas
 * vezes o E1 TERIA agido e quantas vezes o dono concordou; e as regras que ficaram inativas por falta de parâmetro (com a chave que as
 * destrava). Nenhuma ação foi executada por nada daqui.
 */
export const ShadowReport = strict({
  since: IsoDateTime.nullable(),
  totalFired: Count,
  answered: Count,
  agreementBps: Count.nullable(),
  rows: z.array(ShadowReportRow),
  inactive: z.array(InactiveRule),
});
export type ShadowReport = z.infer<typeof ShadowReport>;
