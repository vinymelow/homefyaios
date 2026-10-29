/**
 * O vocabulário dos criativos (M5; ADR-041, IMPLEMENTATION.md §5.10 e §10.6): provedores, modos de produção, estados, checagens,
 * motivos de revisão e as arestas permitidas do estado. É o que o Alfred, o banco e o Jarvis têm em comum, então fica no índice
 * principal e é pequeno de propósito (o orçamento de JavaScript da primeira carga, INV-023). O brief do A6 e a política moram em
 * `@homefy/contracts/agents` e `/proposals`, que o Jarvis não importa.
 */
import { z } from 'zod';

const strict = z.strictObject;

/** Os provedores de vídeo (G-105). `fake` só existe com `CONNECTORS_MODE=fake` (INV-013). */
export const VIDEO_PROVIDER_IDS = ['kling', 'veo', 'dreamina', 'fake'] as const;
export const VideoProviderId = z.enum(VIDEO_PROVIDER_IDS);
export type VideoProviderId = z.infer<typeof VideoProviderId>;

/** Como o vídeo é feito (Blueprint §8.1). O X5 só produz os dois últimos: o primeiro pede um criador de verdade (G-103). */
export const PRODUCTION_MODES = ['REAL_UGC', 'AI_PRESENTER_DEMO', 'PRODUCT_DEMO'] as const;
export const ProductionMode = z.enum(PRODUCTION_MODES);
export type ProductionMode = z.infer<typeof ProductionMode>;
/** Os modos que o X5 sabe produzir. */
export const GENERATED_PRODUCTION_MODES: readonly ProductionMode[] = [
  'AI_PRESENTER_DEMO',
  'PRODUCT_DEMO',
];
/** Os modos em que há pessoa, voz ou cena gerada por IA: a divulgação de IA é obrigatória (G-116). */
export const AI_DISCLOSURE_MODES: readonly ProductionMode[] = ['AI_PRESENTER_DEMO'];

/** O estado de um vídeo (§5.10). As arestas permitidas estão em `CREATIVE_TRANSITIONS`. */
export const CREATIVE_STATUSES = [
  'planned',
  'requested',
  'generating',
  'generated',
  'checked',
  'in_review',
  'approved',
  'rejected',
  'failed',
  'denied',
  'cancelled',
] as const;
export const CreativeStatus = z.enum(CREATIVE_STATUSES);
export type CreativeStatus = z.infer<typeof CreativeStatus>;

/** Quem cumpre cada aresta: o motor do `alfred-scheduler`, o X5 do `alfred-executor` ou a revisão do dono no `alfred-api`. */
export const CREATIVE_ACTORS = ['scheduler', 'executor', 'api'] as const;
export type CreativeActor = (typeof CREATIVE_ACTORS)[number];

export interface CreativeTransition {
  from: CreativeStatus;
  to: CreativeStatus;
  by: CreativeActor;
}

/**
 * As ÚNICAS mudanças de estado que o banco aceita (um gatilho as impõe por papel) e que o motor, o X5 e a API cumprem. Um teste
 * de banco percorre todos os pares de estados contra esta tabela, então ela e o SQL não divergem.
 */
export const CREATIVE_TRANSITIONS: readonly CreativeTransition[] = [
  { from: 'planned', to: 'requested', by: 'scheduler' },
  { from: 'planned', to: 'failed', by: 'scheduler' },
  { from: 'planned', to: 'cancelled', by: 'scheduler' },
  { from: 'requested', to: 'generating', by: 'executor' },
  { from: 'requested', to: 'failed', by: 'executor' },
  { from: 'requested', to: 'denied', by: 'scheduler' },
  { from: 'requested', to: 'cancelled', by: 'scheduler' },
  { from: 'generating', to: 'generated', by: 'executor' },
  { from: 'generating', to: 'failed', by: 'executor' },
  { from: 'generated', to: 'checked', by: 'scheduler' },
  { from: 'generated', to: 'rejected', by: 'scheduler' },
  { from: 'checked', to: 'in_review', by: 'scheduler' },
  { from: 'checked', to: 'approved', by: 'scheduler' },
  { from: 'checked', to: 'rejected', by: 'scheduler' },
  { from: 'in_review', to: 'approved', by: 'api' },
  { from: 'in_review', to: 'rejected', by: 'api' },
  { from: 'rejected', to: 'in_review', by: 'api' },
  { from: 'approved', to: 'rejected', by: 'api' },
];

export const canTransition = (
  from: CreativeStatus,
  to: CreativeStatus,
  by: CreativeActor,
): boolean => CREATIVE_TRANSITIONS.some((t) => t.from === from && t.to === to && t.by === by);

/** Estados em que nada mais acontece sem o dono (a execução do M5 não espera por eles). */
export const CREATIVE_SETTLED_STATUSES: readonly CreativeStatus[] = [
  'approved',
  'rejected',
  'failed',
  'denied',
  'cancelled',
];
/** Estados que estão esperando só a revisão do dono. */
export const CREATIVE_WAITING_OWNER_STATUSES: readonly CreativeStatus[] = ['in_review'];

/** Quem rejeitou: as checagens (objetivas), o Auditor (o dono pode apelar) ou o próprio dono. */
export const REJECTED_BY = ['checks', 'auditor', 'owner'] as const;
export const RejectedBy = z.enum(REJECTED_BY);
export type RejectedBy = z.infer<typeof RejectedBy>;

/** Por que um vídeo não foi gerado (ou não terminou). O texto para o dono acompanha, em português. */
export const CREATIVE_FAILURE_CODES = [
  'provider_not_licensed',
  'provider_unavailable',
  'provider_limit',
  'needs_real_creator',
  'policy_changed',
  'kill_switch',
  'submit_refused',
  'submission_unknown',
  'generation_failed',
  'generation_timeout',
  'fetch_failed',
  'not_mp4',
  'too_large',
  'store_failed',
  'stuck',
  'run_cancelled',
] as const;
export const CreativeFailureCode = z.enum(CREATIVE_FAILURE_CODES);
export type CreativeFailureCode = z.infer<typeof CreativeFailureCode>;

/**
 * As checagens automáticas de cada vídeo (ADR-041, ponto 7). As seis primeiras e a `CK-NAME` são código puro sobre o arquivo e o
 * brief; `CK-PRODUCT`, `CK-TEXT` e `CK-BRANDS` passam pelo `FrameInspector` (no modo real, sem o modelo de visão, são `unknown`).
 */
export const CHECK_IDS = [
  'CK-FORMAT',
  'CK-ASPECT',
  'CK-DURATION',
  'CK-SIZE',
  'CK-AUDIO',
  'CK-SCRIPT',
  'CK-DISCLOSURE',
  'CK-NAME',
  'CK-PRODUCT',
  'CK-TEXT',
  'CK-BRANDS',
] as const;
export const CheckId = z.enum(CHECK_IDS);
export type CheckId = z.infer<typeof CheckId>;
/** As que dependem de olhar o vídeo. */
export const VISUAL_CHECK_IDS: readonly CheckId[] = ['CK-PRODUCT', 'CK-TEXT', 'CK-BRANDS'];

export const CHECK_RESULTS = ['pass', 'fail', 'unknown'] as const;
export const CheckResult = z.enum(CHECK_RESULTS);
export type CheckResult = z.infer<typeof CheckResult>;

export const CreativeCheck = strict({
  id: CheckId,
  result: CheckResult,
  /** O que se mediu, em português ("duração 14,8 s; pedido 15 s"). Nunca texto vindo do provedor. */
  detail: z.string().max(300),
});
export type CreativeCheck = z.infer<typeof CreativeCheck>;

/** Os motivos rápidos da revisão (Especificação §13.5). */
export const REVIEW_REASONS = [
  'wrong_product',
  'illegible_text',
  'claim',
  'artificial_look',
  'other',
] as const;
export const ReviewReason = z.enum(REVIEW_REASONS);
export type ReviewReason = z.infer<typeof ReviewReason>;

export const REVIEW_DECISIONS = ['approve', 'reject', 'appeal'] as const;
export const ReviewDecision = z.enum(REVIEW_DECISIONS);
export type ReviewDecision = z.infer<typeof ReviewDecision>;

/** Por que um vídeo foi para a revisão do dono (`decideReview`, G-109). */
export const REVIEW_REQUIRED_REASONS = [
  'first_in_category',
  'sampled',
  'visual_unverified',
  'rejection_rate_high',
  'appealed',
] as const;
export const ReviewRequiredReason = z.enum(REVIEW_REQUIRED_REASONS);
export type ReviewRequiredReason = z.infer<typeof ReviewRequiredReason>;

/** Os tetos de dinheiro do vídeo (G-115): chaves de `limits`, sem valor inicial (INV-011, P-08). */
export const VIDEO_LIMIT_KEYS = [
  'ai.video_max_cents',
  'ai.daily_cap_cents',
  'ai.cost_per_product_cap_micros',
] as const;
export type VideoLimitKey = (typeof VIDEO_LIMIT_KEYS)[number];

/** A estimativa em centavos inteiros, arredondada PARA CIMA (a conta do teto nunca fica abaixo do custo; INV-010). */
export const microsToCentsCeil = (micros: number): number => Math.ceil(micros / 10_000);
