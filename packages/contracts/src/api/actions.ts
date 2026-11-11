/**
 * DTOs do que o executor X1 fez numa página (M3; IMPLEMENTATION.md §11.2 e §13.2, aba "Publicações"; RECONCILIATION G-65):
 * a lista de ações do produto, e o pedido de reverter uma delas. O Jarvis importa estes mesmos tipos.
 */
import { z } from 'zod';
import { IsoDateTime, Uuid } from '../primitives';

export const ACTION_KINDS = [
  'publish_page',
  'update_description',
  'revert_page',
  /** O rascunho do produto criado na loja (ADR-059). */
  'create_draft_product',
] as const;
export const ActionKind = z.enum(ACTION_KINDS);
export type ActionKind = z.infer<typeof ActionKind>;

export const ACTION_STATUSES = ['started', 'succeeded', 'failed', 'rolled_back'] as const;
export const ActionStatus = z.enum(ACTION_STATUSES);
export type ActionStatus = z.infer<typeof ActionStatus>;

/** Por que uma ação não pode ser revertida agora. */
export const REVERT_REFUSALS = [
  /** A ação não terminou bem (em andamento ou falhou): não há o que desfazer. */
  'not_succeeded',
  /** Já foi revertida. */
  'already_reverted',
  /** Uma reversão não se reverte: publique de novo. */
  'is_revert',
  /** Há uma ação mais nova no produto: desfazer a antiga passaria por cima da nova. */
  'not_latest',
  /** Já existe um pedido de reversão aberto para esta ação. */
  'revert_in_progress',
  /** Criar o rascunho do produto não se desfaz pelo Alfred (INV-006: nada é apagado sozinho): o dono o remove no admin da Shopify (ADR-059). */
  'manual_only',
] as const;
export const RevertRefusal = z.enum(REVERT_REFUSALS);
export type RevertRefusal = z.infer<typeof RevertRefusal>;

/**
 * Por que uma ação do executor termina `failed` (`actions.response.failure.code`; IMPLEMENTATION.md §10.1). O executor e o Jarvis
 * usam ESTA lista: o texto para o dono de cada código mora no Jarvis (`Record<ActionFailureCode, string>`), então um código novo
 * sem texto não passa no typecheck. O campo `failureCode` das ações continua sendo texto livre: uma versão mais nova do
 * executor pode emitir um código que esta tela ainda não conhece, e ela o mostra como está.
 */
export const ACTION_FAILURE_CODES = [
  'bad_proposal',
  'no_gid',
  'target_changed',
  'product_missing',
  'state_mismatch',
  'artifact_missing',
  'html_changed',
  'policy_changed',
  'killswitch',
  'shopify_refused',
  'shopify_error',
  'verification_failed',
  'rollback_failed',
  'drift',
  'not_revertible',
  'snapshot_missing',
  'stuck',
  // X2, anúncios (M6; ADR-047): o que a Meta ou o plano disseram. Nada é criado ativo; o que falha deixa tudo como estava (INV-006).
  'plan_invalid',
  'account_missing',
  'entity_missing',
  'ai_label_missing',
  'meta_refused',
  'meta_error',
  'not_paused',
] as const;
export type ActionFailureCode = (typeof ACTION_FAILURE_CODES)[number];

export const ProductActionView = z.strictObject({
  id: Uuid,
  proposalId: Uuid,
  kind: ActionKind,
  status: ActionStatus,
  startedAt: IsoDateTime,
  finishedAt: IsoDateTime.nullable(),
  /** Por que falhou, em português, para o dono. */
  error: z.string().nullable(),
  /** O código estável da falha (`policy_changed`, `drift`, `verification_failed`...). */
  failureCode: z.string().nullable(),
  /** O cartão (#214) que aprovou, quando a proposta passou pelo dono. */
  approvalCode: z.number().int().positive().nullable(),
  /** O estado de ANTES da escrita (`pre_write`), imutável: a base de tudo o que se desfaz. */
  snapshot: z.strictObject({ id: Uuid, takenAt: IsoDateTime, hash: z.string() }).nullable(),
  /** Reversão: a ação que ela desfaz. */
  revertsActionId: Uuid.nullable(),
  canRevert: z.boolean(),
  cannotRevertReason: RevertRefusal.nullable(),
});
export type ProductActionView = z.infer<typeof ProductActionView>;

/** As ações do X1 neste produto, da mais nova para a mais antiga. */
export const ProductActions = z.strictObject({ items: z.array(ProductActionView) });
export type ProductActions = z.infer<typeof ProductActions>;

export const ActionRollbackRequest = z.strictObject({
  /** Segue mesmo que a página tenha sido editada na loja depois da publicação (a segunda confirmação, INV-006). */
  force: z.boolean().default(false),
});
export type ActionRollbackRequest = z.infer<typeof ActionRollbackRequest>;

/** `202`: a proposta de reversão está criada; a política a libera e o executor a cumpre (o andamento chega pelo fluxo de eventos). */
export const ActionRollbackResponse = z.strictObject({
  proposalId: Uuid,
  /** A ação que se desfaz. */
  actionId: Uuid,
  force: z.boolean(),
});
export type ActionRollbackResponse = z.infer<typeof ActionRollbackResponse>;

// --- A página como a loja a tinha (snapshot), para comparar com a nova (G-71) -------------------------

export const STORE_PAGE_REASONS = ['pre_write', 'nightly', 'initial'] as const;
export const StorePageView = z.strictObject({
  snapshotId: Uuid,
  /** `pre_write`: o estado exato de um instante antes de uma escrita do executor; os outros são as fotos do sincronizador. */
  reason: z.enum(STORE_PAGE_REASONS),
  takenAt: IsoDateTime,
  /** Sempre passado de novo pelo sanitizador: o que veio da loja é dado externo (INV-004). */
  html: z.string(),
  seoTitle: z.string().nullable(),
  seoDescription: z.string().nullable(),
});
export type StorePageView = z.infer<typeof StorePageView>;

/** `GET /api/products/:id/store-page[?snapshot=<id>]`: a foto mais recente (ou a pedida); `null` se o produto não tem foto. */
export const ProductStorePage = z.strictObject({ page: StorePageView.nullable() });
export type ProductStorePage = z.infer<typeof ProductStorePage>;

export const StorePageQuery = z.strictObject({ snapshot: Uuid.optional() });
export type StorePageQuery = z.infer<typeof StorePageQuery>;
