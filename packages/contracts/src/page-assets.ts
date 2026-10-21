/**
 * Os ativos da página (M5b; ADR-046; T-531, T-532): o estado de cada imagem, infográfico ou GIF gerado de uma referência real do produto, e quem
 * cumpre cada mudança de estado. Mesmo molde de `creatives.ts` (ADR-041). A tabela de arestas é a MESMA que o banco impõe por gatilho
 * (`page_asset_transition_ok`); um teste de banco percorre todos os pares.
 */
import { z } from 'zod';

export const PAGE_ASSET_STATUSES = [
  'planned',
  'requested',
  'generating',
  'generated',
  'approved',
  'rejected',
  'failed',
  'denied',
  'cancelled',
] as const;
export const PageAssetStatus = z.enum(PAGE_ASSET_STATUSES);
export type PageAssetStatus = z.infer<typeof PageAssetStatus>;

/** Quem cumpre cada aresta: o motor do `alfred-scheduler` (planeja e decide a porta) ou o X5 do `alfred-executor` (gera e guarda). */
export const PAGE_ASSET_ACTORS = ['scheduler', 'executor'] as const;
export type PageAssetActor = (typeof PAGE_ASSET_ACTORS)[number];

export interface PageAssetTransition {
  from: PageAssetStatus;
  to: PageAssetStatus;
  by: PageAssetActor;
}

export const PAGE_ASSET_TRANSITIONS: readonly PageAssetTransition[] = [
  { from: 'planned', to: 'requested', by: 'scheduler' },
  { from: 'planned', to: 'failed', by: 'scheduler' },
  { from: 'planned', to: 'cancelled', by: 'scheduler' },
  { from: 'requested', to: 'generating', by: 'executor' },
  { from: 'requested', to: 'failed', by: 'executor' },
  { from: 'requested', to: 'denied', by: 'scheduler' },
  { from: 'requested', to: 'cancelled', by: 'scheduler' },
  { from: 'generating', to: 'generated', by: 'executor' },
  { from: 'generating', to: 'failed', by: 'executor' },
  { from: 'generated', to: 'approved', by: 'scheduler' },
  { from: 'generated', to: 'rejected', by: 'scheduler' },
  { from: 'generated', to: 'cancelled', by: 'scheduler' },
  { from: 'approved', to: 'cancelled', by: 'scheduler' },
];

export const canTransitionPageAsset = (
  from: PageAssetStatus,
  to: PageAssetStatus,
  by: PageAssetActor,
): boolean => PAGE_ASSET_TRANSITIONS.some((t) => t.from === from && t.to === to && t.by === by);

/** Estados em que o ativo não anda mais sozinho. */
export const PAGE_ASSET_SETTLED_STATUSES: readonly PageAssetStatus[] = [
  'approved',
  'rejected',
  'failed',
  'denied',
  'cancelled',
];

/** Por que um ativo falhou (o mesmo vocabulário da tabela; a tela diz o motivo em português, nunca o texto do provedor). */
export const PAGE_ASSET_FAILURE_CODES = [
  'provider_not_licensed',
  'provider_unavailable',
  'provider_limit',
  'policy_changed',
  'kill_switch',
  'submit_refused',
  'submission_unknown',
  'generation_failed',
  'not_image',
  'too_large',
  'wrong_size',
  'store_failed',
  'stuck',
  'run_cancelled',
] as const;
export const PageAssetFailureCode = z.enum(PAGE_ASSET_FAILURE_CODES);
export type PageAssetFailureCode = z.infer<typeof PageAssetFailureCode>;

/** Os tipos de arquivo que um ativo pode ser (SVG nunca: pode levar script, INV-004). */
export const PAGE_ASSET_MEDIA_TYPES = [
  'image/png',
  'image/jpeg',
  'image/webp',
  'image/gif',
] as const;
export const PageAssetMediaType = z.enum(PAGE_ASSET_MEDIA_TYPES);
export type PageAssetMediaType = z.infer<typeof PageAssetMediaType>;

/** Como o ativo nasceu: do fornecedor, editado ou gerado por IA. Toda tela mostra. */
export const PAGE_ASSET_PROVENANCES = ['authentic', 'edited', 'ai_generated'] as const;
export const PageAssetProvenance = z.enum(PAGE_ASSET_PROVENANCES);
export type PageAssetProvenance = z.infer<typeof PageAssetProvenance>;

/** Os provedores de imagem (o falso primeiro; os reais só com a licença confirmada pelo dono, ADR-046 ponto 4). */
export const IMAGE_PROVIDER_IDS = ['fake', 'openai', 'google'] as const;
export const ImageProviderId = z.enum(IMAGE_PROVIDER_IDS);
export type ImageProviderId = z.infer<typeof ImageProviderId>;
