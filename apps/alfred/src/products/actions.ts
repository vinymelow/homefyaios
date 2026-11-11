/**
 * O que o executor X1 fez numa página, e o pedido de reverter (M3; IMPLEMENTATION.md §11.2, §13.2 "Publicações";
 * RECONCILIATION G-65). A API não escreve na loja (INV-001): reverter CRIA uma proposta `shopify.revert_page` (origem `operator`,
 * com a passkey recente que a rota exigiu), a política a libera (`POL-REVERT-001`) e o executor a cumpre.
 *
 * Só a ÚLTIMA ação bem-sucedida de um produto se reverte: uma ação mais nova (inclusive uma ainda em andamento) fica por cima,
 * e desfazer a antiga passaria por cima da nova. A mesma conta serve à lista (`canRevert`) e ao pedido, então a tela nunca
 * oferece o que a rota recusaria.
 */
import type {
  ActionKind,
  ActionRollbackRequest,
  ActionRollbackResponse,
  ProductActions,
  ProductActionView,
  RevertRefusal,
} from '@homefy/contracts';
import { ConflictError, NotFoundError, uuidv7 } from '@homefy/core';
import type { PoolClient, Queryable } from '@homefy/db';
import { emit } from '../ledger/emit';

const KIND_OF: Readonly<Record<string, ActionKind>> = {
  'shopify.publish_page': 'publish_page',
  'shopify.update_description': 'update_description',
  'shopify.revert_page': 'revert_page',
  'shopify.create_draft_product': 'create_draft_product',
};

/** Estados em que uma proposta de reversão ainda vai executar (ou está executando). */
const OPEN_PROPOSAL = ['pending_policy', 'allowed', 'awaiting_approval', 'approved', 'executing'];

interface ActionRow {
  id: string;
  proposal_id: string;
  status: ProductActionView['status'];
  started_at: Date;
  finished_at: Date | null;
  error: string | null;
  failure_code: string | null;
  action_type: string;
  reverts_action_id: string | null;
  approval_code: number | null;
  snapshot_id: string | null;
  snapshot_taken_at: Date | null;
  snapshot_hash: string | null;
}

const iso = (d: Date): string => d.toISOString();

/** As ações de um produto com tudo o que a lista e o pedido de reversão precisam, da mais nova para a mais antiga. */
async function actionsOf(db: Queryable, productId: string): Promise<ActionRow[]> {
  const { rows } = await db.query<ActionRow>(
    `SELECT a.id, a.proposal_id, a.status, a.started_at, a.finished_at, a.error,
            a.response -> 'failure' ->> 'code' AS failure_code,
            p.action_type, p.payload ->> 'actionId' AS reverts_action_id, ap.short_code AS approval_code,
            s.id AS snapshot_id, s.taken_at AS snapshot_taken_at, s.content_hash AS snapshot_hash
       FROM actions a
       JOIN proposals p ON p.id = a.proposal_id
       LEFT JOIN approvals ap ON ap.proposal_id = p.id
       LEFT JOIN shopify_snapshots s
         ON s.id = CASE WHEN a.rollback ->> 'snapshotId' ~ '^[0-9a-f-]{36}$'
                        THEN (a.rollback ->> 'snapshotId')::uuid END
      WHERE p.target ->> 'productId' = $1
      ORDER BY a.started_at DESC, a.id DESC`,
    [productId],
  );
  return rows;
}

/** As ações que já têm um pedido de reversão aberto. */
async function revertsInProgress(db: Queryable, productId: string): Promise<Set<string>> {
  const { rows } = await db.query<{ action_id: string }>(
    `SELECT payload ->> 'actionId' AS action_id FROM proposals
      WHERE action_type = 'shopify.revert_page' AND target ->> 'productId' = $1 AND status::text = ANY($2::text[])`,
    [productId, OPEN_PROPOSAL],
  );
  return new Set(rows.map((r) => r.action_id));
}

/** Por que a ação `row` não se reverte agora (ou `null` se se reverte). `rows` está da mais nova para a mais antiga. */
function refusalOf(
  row: ActionRow,
  rows: readonly ActionRow[],
  inProgress: ReadonlySet<string>,
): RevertRefusal | null {
  if (row.action_type === 'shopify.revert_page') return 'is_revert';
  // ADR-059: o rascunho criado não se desfaz pelo Alfred (INV-006); o dono o remove no admin da Shopify.
  if (row.action_type === 'shopify.create_draft_product') return 'manual_only';
  if (row.status === 'rolled_back') return 'already_reverted';
  if (row.status !== 'succeeded') return 'not_succeeded';
  // A mais nova entre as que estão em andamento ou deram certo: a que ficou por cima.
  const newest = rows.find((r) => r.status === 'started' || r.status === 'succeeded');
  if (newest?.id !== row.id) return 'not_latest';
  if (inProgress.has(row.id)) return 'revert_in_progress';
  return null;
}

export async function listActions(db: Queryable, productId: string): Promise<ProductActions> {
  const rows = await actionsOf(db, productId);
  const inProgress = await revertsInProgress(db, productId);
  const items: ProductActionView[] = [];
  for (const row of rows) {
    const kind = KIND_OF[row.action_type];
    if (!kind) continue; // ação de outro executor (M5 em diante): a aba de publicações não a mostra
    const refusal = refusalOf(row, rows, inProgress);
    items.push({
      id: row.id,
      proposalId: row.proposal_id,
      kind,
      status: row.status,
      startedAt: iso(row.started_at),
      finishedAt: row.finished_at ? iso(row.finished_at) : null,
      error: row.error,
      failureCode: row.failure_code,
      approvalCode: row.approval_code,
      snapshot:
        row.snapshot_id && row.snapshot_taken_at && row.snapshot_hash
          ? { id: row.snapshot_id, takenAt: iso(row.snapshot_taken_at), hash: row.snapshot_hash }
          : null,
      revertsActionId: kind === 'revert_page' ? row.reverts_action_id : null,
      canRevert: refusal === null,
      cannotRevertReason: refusal,
    });
  }
  return { items };
}

const REFUSAL_TEXT: Readonly<Record<RevertRefusal, { code: string; message: string }>> = {
  not_succeeded: {
    code: 'action.not_revertible',
    message: 'Só uma ação que terminou bem pode ser revertida.',
  },
  already_reverted: { code: 'action.not_revertible', message: 'Esta ação já foi revertida.' },
  is_revert: {
    code: 'action.not_revertible',
    message: 'Uma reversão não se reverte. Se quiser a página de volta, publique de novo.',
  },
  not_latest: {
    code: 'action.not_latest',
    message:
      'Há uma ação mais nova neste produto. Reverta primeiro a mais nova: desfazer esta passaria por cima dela.',
  },
  revert_in_progress: {
    code: 'action.revert_in_progress',
    message: 'Já existe um pedido de reversão em andamento para esta ação.',
  },
  manual_only: {
    code: 'action.not_revertible',
    message:
      'O rascunho criado na loja não se desfaz por aqui: o Alfred nunca apaga um produto. Remova-o no admin da Shopify.',
  },
};

/**
 * O pedido de reversão do dono (a passkey recente já foi exigida pela rota). Cria a proposta `shopify.revert_page`, que a
 * política libera e o executor cumpre, e grava `proposal.created` no Ledger, na mesma transação.
 */
export async function requestRevert(
  tx: PoolClient,
  actionId: string,
  input: ActionRollbackRequest,
  ttlMinutes: number,
): Promise<ActionRollbackResponse> {
  const found = await tx.query<{ product_id: string | null; shopify_gid: string | null }>(
    `SELECT p.target ->> 'productId' AS product_id, p.target ->> 'shopifyGid' AS shopify_gid
       FROM actions a JOIN proposals p ON p.id = a.proposal_id WHERE a.id = $1`,
    [actionId],
  );
  const target = found.rows[0];
  if (!target?.product_id) throw new NotFoundError('action.not_found', 'ação não encontrada');

  // Dois pedidos juntos para o mesmo produto não criam duas propostas: o segundo espera e vê o primeiro.
  await tx.query('SELECT pg_advisory_xact_lock(hashtextextended($1, 0))', [
    `revert:${target.product_id}`,
  ]);
  const rows = await actionsOf(tx, target.product_id);
  const row = rows.find((r) => r.id === actionId);
  if (!row || !KIND_OF[row.action_type]) {
    throw new NotFoundError('action.not_found', 'ação não encontrada');
  }
  const refusal = refusalOf(row, rows, await revertsInProgress(tx, target.product_id));
  if (refusal !== null) {
    const { code, message } = REFUSAL_TEXT[refusal];
    throw new ConflictError(code, message, { details: { reason: refusal } });
  }
  if (!target.shopify_gid) {
    throw new ConflictError(
      'action.not_revertible',
      'Esta ação não tem o produto da loja registrado.',
    );
  }

  const proposalId = uuidv7();
  await tx.query(
    `INSERT INTO proposals (id, proposed_by, action_type, target, payload, rationale, risk, money_at_risk_cents, expires_at)
     VALUES ($1, 'operator', 'shopify.revert_page', $2::jsonb, $3::jsonb, $4, 'low', 0,
             now() + make_interval(mins => $5))`,
    [
      proposalId,
      JSON.stringify({
        type: 'product',
        productId: target.product_id,
        shopifyGid: target.shopify_gid,
      }),
      JSON.stringify({ actionId, force: input.force }),
      input.force
        ? 'Reverter a publicação, mesmo com a página editada na loja depois dela (você confirmou).'
        : 'Reverter a publicação: repor a página que a loja tinha antes.',
      ttlMinutes,
    ],
  );
  await emit(tx, {
    type: 'proposal.created',
    subject: { type: 'proposal', id: proposalId },
    actor: 'operator',
    payload: { proposalId, actionType: 'shopify.revert_page', risk: 'low' },
  });
  return { proposalId, actionId, force: input.force };
}
