/**
 * Os textos da aba Publicações (§13.2) e do andamento da execução no cartão (§13.3), para o dono, em português do Brasil. Quem
 * decide o que se pode reverter é a Alfred (`canRevert` e `cannotRevertReason` vêm prontos); aqui só se traduz.
 */
import type {
  ActionFailureCode,
  ActionKind,
  ActionStatus,
  ProductActionView,
  RevertRefusal,
} from '@homefy/contracts';
import { labelOf } from './lookup';

export const ACTION_KIND_LABEL: Record<ActionKind, string> = {
  publish_page: 'Publicação da página',
  update_description: 'Descrição atualizada (produto em rascunho)',
  revert_page: 'Reversão',
  create_draft_product: 'Rascunho criado na loja',
};

export const ACTION_STATUS_LABEL: Record<ActionStatus, string> = {
  started: 'Em andamento',
  succeeded: 'Concluída',
  failed: 'Falhou',
  rolled_back: 'Revertida',
};

/**
 * Por que uma ação terminou sem escrever o que foi pedido (`actions.response.failure.code`). Todo código do contrato precisa de
 * texto aqui (o tipo exige); um código que uma versão mais nova do executor emita e esta tela ainda não conheça aparece como está.
 */
const FAILURE_LABEL: Record<ActionFailureCode, string> = {
  bad_proposal: 'A proposta estava incompleta',
  no_gid: 'O produto ainda não existe na loja',
  target_changed: 'O produto mudou de endereço na loja',
  product_missing: 'O produto saiu da loja',
  state_mismatch: 'O estado do produto na loja mudou',
  artifact_missing: 'A página não está mais disponível',
  html_changed: 'O HTML não é o que o Auditor viu',
  policy_changed: 'A política mudou antes da escrita',
  killswitch: 'O kill switch parou a escrita',
  shopify_refused: 'A Shopify recusou a gravação',
  shopify_error: 'A Shopify não aceitou a gravação',
  verification_failed: 'A loja não ficou como pedido, e voltou ao que era',
  rollback_failed: 'A reposição automática falhou: confira a loja',
  drift: 'A página foi editada na loja depois da publicação',
  not_revertible: 'Esta ação não pode ser revertida',
  snapshot_missing: 'O estado de antes não existe mais',
  stuck: 'A execução travou e foi encerrada',
  plan_invalid: 'O plano não vale mais (margem, tetos ou criativos mudaram)',
  account_missing: 'A conta de anúncios não está pronta',
  entity_missing: 'O anúncio não existe mais no Alfred',
  ai_label_missing: 'O rótulo de IA não está confirmado',
  meta_refused: 'A Meta recusou o pedido',
  meta_error: 'A Meta não respondeu direito; nada foi criado ativo',
  not_paused: 'A Meta devolveu algo ativo: nada foi ligado',
};
export const failureText = (code: string): string => labelOf(FAILURE_LABEL, code);

export const REVERT_REFUSAL_TEXT: Record<RevertRefusal, string> = {
  not_succeeded: 'Só se reverte uma ação que terminou bem.',
  manual_only: 'O Alfred não apaga produtos. Para desfazer, remova o rascunho no admin da Shopify.',
  already_reverted: 'Esta ação já foi revertida.',
  is_revert: 'Uma reversão não se reverte. Para ter a página de volta, publique de novo.',
  not_latest: 'Há uma ação mais nova neste produto: reverta primeiro a mais nova.',
  revert_in_progress: 'Já existe um pedido de reversão em andamento.',
};

/**
 * A reversão desta ação parou porque a loja foi editada depois da publicação (o executor recusou sem apagar o trabalho do
 * dono, INV-006)? Então a tela oferece a segunda confirmação ("Reverter mesmo assim").
 */
export function stoppedByDrift(
  action: ProductActionView,
  all: readonly ProductActionView[],
): boolean {
  // A lista vem da mais nova para a mais antiga: a primeira reversão desta ação é a última que se tentou.
  const lastAttempt = all.find((a) => a.kind === 'revert_page' && a.revertsActionId === action.id);
  return lastAttempt?.status === 'failed' && lastAttempt.failureCode === 'drift';
}

/** O andamento da execução de uma proposta aprovada, como o cartão o conta (a ação do X1, ou a falta dela). */
export type ProgressState = 'waiting' | 'running' | 'done' | 'failed' | 'reverted';

export function progressOf(
  proposalStatus: string,
  action: { status: ActionStatus } | null,
): ProgressState | null {
  if (proposalStatus === 'rolled_back' || action?.status === 'rolled_back') return 'reverted';
  if (proposalStatus === 'executed' || action?.status === 'succeeded') return 'done';
  if (proposalStatus === 'failed' || action?.status === 'failed') return 'failed';
  if (proposalStatus === 'executing' || action?.status === 'started') return 'running';
  if (proposalStatus === 'approved' || proposalStatus === 'allowed') return 'waiting';
  return null;
}

export const PROGRESS_TEXT: Record<ProgressState, string> = {
  waiting: 'Liberada. O executor vai escrever na loja em instantes.',
  running: 'Escrevendo na loja e conferindo o resultado…',
  done: 'Concluída: a loja ficou como a página aprovada.',
  failed: 'A execução terminou sem escrever o que foi pedido.',
  reverted: 'Revertida: a loja voltou à página de antes.',
};
