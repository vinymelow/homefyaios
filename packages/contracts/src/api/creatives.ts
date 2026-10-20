/**
 * Os criativos na API (M5; IMPLEMENTATION.md §10.6 e §13.5; ADR-041 pontos 9, 10 e 13): a lista e o detalhe de cada vídeo, o pedido de
 * uma rodada, a revisão do dono e o relatório por provedor (o bake-off e o custo por vídeo aprovado). O Jarvis e o Alfred validam a
 * MESMA forma.
 *
 * O vídeo em si NÃO está aqui: ele sai pelo proxy `GET /api/creatives/:id/media`, e o navegador nunca vê o endereço do R2. Nada que
 * veio do provedor aparece como texto: o que o dono lê é o que o Alfred mediu (`detail` das checagens) ou o motivo em português.
 */
import { z } from 'zod';
import {
  CreativeCheck,
  CreativeFailureCode,
  CreativeStatus,
  ProductionMode,
  RejectedBy,
  REVIEW_REASONS,
  ReviewDecision,
  ReviewReason,
  ReviewRequiredReason,
  VideoProviderId,
} from '../creatives';
import { IsoDateTime, MicroUsd, ProductStage, Uuid } from '../primitives';

const strict = z.strictObject;

export const CREATIVES_DEFAULT_LIMIT = 50;
export const CREATIVES_MAX_LIMIT = 200;

export const CreativeListQuery = strict({
  product: Uuid.optional(),
  status: CreativeStatus.optional(),
  cursor: z.string().min(1).max(200).optional(),
  limit: z.coerce.number().int().min(1).max(CREATIVES_MAX_LIMIT).default(CREATIVES_DEFAULT_LIMIT),
});
export type CreativeListQuery = z.infer<typeof CreativeListQuery>;

/** O que se sabe do arquivo (a sondagem do MP4). `null` até o vídeo existir. */
export const CreativeMediaView = strict({
  bytes: z.number().int().min(0),
  durationMs: z.number().int().min(0),
  width: z.number().int().min(0),
  height: z.number().int().min(0),
  hasAudio: z.boolean(),
});
export type CreativeMediaView = z.infer<typeof CreativeMediaView>;

export const CreativeView = strict({
  id: Uuid,
  productId: Uuid,
  /** O título do produto como o Jarvis o mostra (é texto da loja: sempre como texto puro). */
  productTitle: z.string().nullable(),
  /** `{produto}_{conceito}_{gancho}_v{n}`. */
  name: z.string(),
  status: CreativeStatus,
  conceptId: z.string(),
  hookId: z.string(),
  variant: z.number().int().min(1),
  /** As cinco escolhas do conceito (linhas e colunas da matriz). */
  angle: z.string(),
  format: z.string(),
  persona: z.string(),
  setting: z.string(),
  proofType: z.string(),
  productionMode: ProductionMode,
  aiDisclosure: z.boolean(),
  aiLabelApplied: z.boolean(),
  provider: VideoProviderId,
  /**
   * O vídeo NÃO é de verdade: veio do provedor falso (`provider: 'fake'`) ou de qualquer provedor com conectores falsos
   * (`CONNECTORS_MODE=fake`, o serviço `fake-video` que fala os protocolos da Kling e do Veo). Nenhuma tela o apresenta como real
   * (ADR-041 ponto 13; INV-013).
   */
  simulated: z.boolean(),
  /** O gancho deste vídeo (a fala dos primeiros segundos), para a célula da matriz. */
  hookLine: z.string(),
  lengthSeconds: z.number().int().min(1),
  estimateUsdMicros: MicroUsd,
  /** O custo registrado depois que o vídeo ficou pronto. */
  costUsdMicros: MicroUsd.nullable(),
  media: CreativeMediaView.nullable(),
  checksPassed: z.boolean().nullable(),
  checks: z.array(CreativeCheck),
  auditVerdict: z.enum(['PASS', 'REWORK', 'BLOCK']).nullable(),
  auditIssueCount: z.number().int().min(0).nullable(),
  rejectedBy: RejectedBy.nullable(),
  /** Por que está na revisão do dono (ou foi amostrado). */
  reviewRequiredReason: ReviewRequiredReason.nullable(),
  reviewReasons: z.array(ReviewReason),
  reviewedAt: IsoDateTime.nullable(),
  reviewedVia: z.enum(['owner', 'auto']).nullable(),
  failureCode: CreativeFailureCode.nullable(),
  failureMessage: z.string().nullable(),
  createdAt: IsoDateTime,
  updatedAt: IsoDateTime,
});
export type CreativeView = z.infer<typeof CreativeView>;

export const CreativeListResponse = strict({
  items: z.array(CreativeView),
  nextCursor: z.string().nullable(),
});
export type CreativeListResponse = z.infer<typeof CreativeListResponse>;

export const CreativeBeatView = strict({
  beat: z.string(),
  time: z.string(),
  visual: z.string(),
  spoken: z.string(),
  onScreen: z.string(),
  productAction: z.string(),
  /** Quantos fatos sustentam o beat (os ids ficam no servidor). */
  facts: z.number().int().min(0),
});

export const CreativeAuditIssueView = strict({
  ruleId: z.string(),
  check: z.string(),
  severity: z.enum(['low', 'medium', 'high', 'block']),
  location: z.string(),
  quote: z.string().nullable(),
  fix: z.string(),
});

export const CreativeReviewView = strict({
  id: Uuid,
  decision: ReviewDecision,
  reasons: z.array(ReviewReason),
  note: z.string().nullable(),
  decidedAt: IsoDateTime,
});

export const CreativeDetail = strict({
  creative: CreativeView,
  script: strict({
    cta: z.string(),
    beats: z.array(CreativeBeatView),
    voice: z.string(),
    captions: z.boolean(),
    shots: z.array(z.string()),
    assetsNeeded: z.array(z.string()),
  }),
  auditIssues: z.array(CreativeAuditIssueView),
  reviews: z.array(CreativeReviewView),
  /** O resultado visual vem do provedor falso (modo falso) ou não existe ainda: o Jarvis o rotula assim. */
  visualSource: z.enum(['simulated', 'unavailable']).nullable(),
});
export type CreativeDetail = z.infer<typeof CreativeDetail>;

/** `POST /api/products/:id/creatives`. Dois provedores = o bake-off (os mesmos roteiros nos dois). */
export const CreativesRequestBody = strict({
  providers: z.array(VideoProviderId).min(1).max(2).optional(),
  note: z.string().trim().min(1).max(500).optional(),
});
export type CreativesRequestBody = z.infer<typeof CreativesRequestBody>;

export const CreativesRequestResponse = strict({
  productId: Uuid,
  providers: z.array(VideoProviderId).min(1).max(2),
  /** O evento `creatives.requested` que abre a execução. */
  eventId: Uuid,
});
export type CreativesRequestResponse = z.infer<typeof CreativesRequestResponse>;

/**
 * `POST /api/creatives/:id/review`. `expectedStatus` é o estado que o dono viu: se o vídeo mudou desde então, a resposta é 409
 * (como `expectedLevel` do kill switch). `reasons` só vale em `reject`; sem nenhum, vale `other`.
 */
export const CreativeReviewRequest = strict({
  decision: ReviewDecision,
  reasons: z.array(ReviewReason).max(REVIEW_REASONS.length).optional(),
  note: z.string().trim().min(1).max(500).optional(),
  expectedStatus: CreativeStatus,
});
export type CreativeReviewRequest = z.infer<typeof CreativeReviewRequest>;

export const CreativeReviewResponse = strict({
  id: Uuid,
  status: CreativeStatus,
  decision: ReviewDecision,
  reviewedAt: IsoDateTime,
});
export type CreativeReviewResponse = z.infer<typeof CreativeReviewResponse>;

// --- Relatório (o bake-off e o custo por vídeo aprovado) -------------------------------------------------------------------

export const CreativeReportGroup = strict({
  /** O provedor (`by=provider`). */
  key: z.string(),
  /** Quantos vídeos foram pedidos (linhas que chegaram a `requested`). */
  requested: z.number().int().min(0),
  generated: z.number().int().min(0),
  failed: z.number().int().min(0),
  /** Quantos dos gerados passaram em TODAS as checagens (a barra de 70% do marco). */
  checksPassed: z.number().int().min(0),
  auditPassed: z.number().int().min(0),
  approved: z.number().int().min(0),
  rejected: z.number().int().min(0),
  costUsdMicros: MicroUsd,
  /** Custo total ÷ vídeos gerados; `null` sem nenhum. */
  costPerGeneratedUsdMicros: MicroUsd.nullable(),
  /** Custo total ÷ vídeos aprovados; `null` sem nenhum aprovado (não se inventa a média). */
  costPerApprovedUsdMicros: MicroUsd.nullable(),
  /** Média de segundos entre o envio ao provedor e o vídeo guardado; `null` sem nenhum. */
  avgSecondsToReady: z.number().int().min(0).nullable(),
});
export type CreativeReportGroup = z.infer<typeof CreativeReportGroup>;

export const CreativeReport = strict({
  by: z.literal('provider'),
  groups: z.array(CreativeReportGroup),
  totals: CreativeReportGroup.omit({ key: true }),
});
export type CreativeReport = z.infer<typeof CreativeReport>;

export const CreativeReportQuery = strict({
  by: z.literal('provider').default('provider'),
  product: Uuid.optional(),
});
export type CreativeReportQuery = z.infer<typeof CreativeReportQuery>;

// --- Resumo por produto e opções do pedido (a tela /creatives) ---------------------------------------------------------------

/** A rodada que anda (ou parou) para o produto, `PLB-CREATIVE-001`: o passo e, se parou, o motivo. O detalhe está na aba Execuções. */
export const CreativeRunView = strict({
  id: Uuid,
  state: z.enum(['running', 'waiting', 'blocked']),
  /** `brief`, `script_audit`, `produce` ou `review`. */
  step: z.string().nullable(),
  blockReason: z.string().nullable(),
});
export type CreativeRunView = z.infer<typeof CreativeRunView>;

export const CreativeProductSummary = strict({
  productId: Uuid,
  /** O título da loja: sempre texto puro. */
  title: z.string().nullable(),
  stage: ProductStage,
  /** Quantos vídeos o produto tem, em qualquer estado. */
  total: z.number().int().min(0),
  /** Quantos em cada estado (todos os estados, com zero). */
  counts: z.record(CreativeStatus, z.number().int().min(0)),
  run: CreativeRunView.nullable(),
  /**
   * Dá para pedir uma rodada agora: o estágio serve e nenhuma rodada anda. O resto (envio de origem, copy, provedor, tetos) o
   * `POST /api/products/:id/creatives` confere e explica em português.
   */
  canRequest: z.boolean(),
  lastActivityAt: IsoDateTime.nullable(),
});
export type CreativeProductSummary = z.infer<typeof CreativeProductSummary>;

export const CreativesSummaryResponse = strict({
  /** Os produtos com vídeo, os que estão num estágio de criativos e os que já podem pedir uma rodada. */
  products: z.array(CreativeProductSummary),
  /** Quantos vídeos esperam o dono, em todos os produtos. */
  inReview: z.number().int().min(0),
});
export type CreativesSummaryResponse = z.infer<typeof CreativesSummaryResponse>;

export const CreativeProviderOption = strict({
  id: VideoProviderId,
  /** O dono confirmou a licença de uso comercial (P3). Sem isso o pedido é recusado e nada é gerado. */
  commercialUseOk: z.boolean(),
  /** Preço, duração e formato foram conferidos numa chamada de verdade; falso = vêm da documentação pública. */
  verified: z.boolean(),
  pricePerSecondUsdMicros: MicroUsd,
  /** As durações (em segundos) que a API do provedor aceita. */
  allowedSeconds: z.array(z.number().int().min(1)).min(1),
});
export type CreativeProviderOption = z.infer<typeof CreativeProviderOption>;

/** `GET /api/creatives/options`: o que o diálogo "Pedir criativos" precisa para dizer a verdade antes de o dono pedir. */
export const CreativesOptionsResponse = strict({
  /** A rodada: conceitos × ganchos por conceito = vídeos por provedor (`creatives.yaml`). */
  concepts: z.number().int().min(1),
  hooksPerConcept: z.number().int().min(1),
  defaultProvider: VideoProviderId,
  /** Quantos aprovados o produto precisa para ir ao teste de anúncios. */
  minApprovedForTest: z.number().int().min(1),
  providers: z.array(CreativeProviderOption),
  /** `CONNECTORS_MODE=fake`: o provedor falso existe, e nenhum vídeo é de verdade. */
  simulated: z.boolean(),
});
export type CreativesOptionsResponse = z.infer<typeof CreativesOptionsResponse>;
