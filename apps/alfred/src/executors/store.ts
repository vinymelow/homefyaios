/**
 * O banco do executor X1 (M3; ADR-036): todo o SQL do laço num lugar só, para que a lógica (`x1.ts`) leia como a sequência de
 * etapas que é. O papel `executor_rw` só tem estes caminhos (migrações 0004 e 0012): muda o status da proposta por
 * `mark_proposal()`, escreve `actions` e `shopify_snapshots` (`pre_write`), emite eventos como `executor:X1`.
 *
 * Cada transição de estado e o evento que a conta vão na MESMA transação (INV-009): ou os dois existem ou nenhum.
 */
import type { EventPayload } from '@homefy/contracts';
import { CopyDoc, HtmlFragment } from '@homefy/contracts/agents';
import { InvariantError, uuidv7 } from '@homefy/core';
import { markProposal, withTransaction, type Pool, type Queryable } from '@homefy/db';
import { originatingCopyId } from '../audit/input';
import type { ProductSnapshotPayload } from '../connectors/shopify/reader';
import { emit } from '../ledger/emit';
import type { StoredProposal } from '../policy/facts';
import { PROPOSAL_COLUMNS, toStored, type ProposalSql } from '../policy/stored';

/**
 * Quem escreve a ação: o X1 (Shopify), o X2 (anúncios, ADR-047) ou o X5 (vídeo, ADR-041). O papel do banco é o mesmo (`executor_rw`); o que muda é o id em
 * `actions.executor`, o ator dos eventos e o prefixo da chave de idempotência (uma proposta, uma ação, ADR-036 ponto 3).
 */
export interface ExecutorIdentity {
  id: 'X1' | 'X2' | 'X3' | 'X5' | 'X6';
  actor: string;
  keyPrefix: string;
}
export const X1_IDENTITY: ExecutorIdentity = { id: 'X1', actor: 'executor:X1', keyPrefix: 'x1' };
export const X2_IDENTITY: ExecutorIdentity = { id: 'X2', actor: 'executor:X2', keyPrefix: 'x2' };
/** X3 é o executor de mensagens de saída (WhatsApp do dono e, no M12, a resposta FALSA a cliente): mesma família, chaves por `proposalId` distintas. */
export const X3_IDENTITY: ExecutorIdentity = { id: 'X3', actor: 'executor:X3', keyPrefix: 'x3' };
export const X5_IDENTITY: ExecutorIdentity = { id: 'X5', actor: 'executor:X5', keyPrefix: 'x5' };
/** X6 é o comentário que vira DM (M15; ADR-073): liga e desliga posts (propostas) e envia a DM (fila própria, uma por comentário). */
export const X6_IDENTITY: ExecutorIdentity = { id: 'X6', actor: 'executor:X6', keyPrefix: 'x6' };

export const EXECUTOR_ACTOR = X1_IDENTITY.actor;
export const EXECUTOR_ID = X1_IDENTITY.id;

/** A chave de idempotência de uma ação (ADR-036 ponto 3): uma proposta, uma ação. */
export const idempotencyKeyOf = (
  proposalId: string,
  identity: ExecutorIdentity = X1_IDENTITY,
): string => `${identity.keyPrefix}:${proposalId}`;

export type ActionStatus = 'started' | 'succeeded' | 'failed' | 'rolled_back';

export interface ActionRow {
  id: string;
  proposalId: string;
  status: ActionStatus;
  request: Record<string, unknown>;
  response: Record<string, unknown> | null;
  externalRef: string | null;
  rollback: Record<string, unknown> | null;
  error: string | null;
  /** Há quantos segundos a ação começou, pelo relógio do BANCO (o mesmo que carimbou `started_at`). */
  ageSeconds: number;
}

interface ActionSql {
  id: string;
  proposal_id: string;
  status: ActionStatus;
  request: Record<string, unknown>;
  response: Record<string, unknown> | null;
  external_ref: string | null;
  rollback: Record<string, unknown> | null;
  error: string | null;
  age_seconds: number;
}

const ACTION_COLUMNS = `a.id, a.proposal_id, a.status, a.request, a.response, a.external_ref, a.rollback, a.error,
       extract(epoch FROM (now() - a.started_at))::float8 AS age_seconds`;

const toAction = (r: ActionSql): ActionRow => ({
  id: r.id,
  proposalId: r.proposal_id,
  status: r.status,
  request: r.request,
  response: r.response,
  externalRef: r.external_ref,
  rollback: r.rollback,
  error: r.error,
  ageSeconds: Number(r.age_seconds),
});

// --- Leituras -------------------------------------------------------------------------------------------------------

export async function loadProposal(db: Queryable, id: string): Promise<StoredProposal | null> {
  const { rows } = await db.query<ProposalSql>(
    `SELECT ${PROPOSAL_COLUMNS} FROM proposals p WHERE p.id = $1`,
    [id],
  );
  return rows[0] ? toStored(rows[0]) : null;
}

export async function findActionByProposal(
  db: Queryable,
  proposalId: string,
): Promise<ActionRow | null> {
  const { rows } = await db.query<ActionSql>(
    `SELECT ${ACTION_COLUMNS} FROM actions a WHERE a.proposal_id = $1`,
    [proposalId],
  );
  return rows[0] ? toAction(rows[0]) : null;
}

export async function findAction(db: Queryable, id: string): Promise<ActionRow | null> {
  const { rows } = await db.query<ActionSql>(
    `SELECT ${ACTION_COLUMNS} FROM actions a WHERE a.id = $1`,
    [id],
  );
  return rows[0] ? toAction(rows[0]) : null;
}

/** Quem liberou a proposta: o dono (existe uma aprovação `approve`) ou a política. Vale depois de a proposta virar `executing`. */
export async function wasApproved(db: Queryable, proposalId: string): Promise<boolean> {
  const { rows } = await db.query<{ approved: boolean }>(
    `SELECT EXISTS (SELECT 1 FROM approvals WHERE proposal_id = $1 AND decision = 'approve') AS approved`,
    [proposalId],
  );
  return rows[0]?.approved === true;
}

/**
 * O fluxo a que a ação pertence: o da execução do playbook que a propôs; a reversão (do dono, sem execução) segue o fluxo do
 * `proposal.created` dela; na falta de ambos, abre um novo.
 */
export async function correlationOf(db: Queryable, proposal: StoredProposal): Promise<string> {
  if (proposal.runId) {
    const run = await db.query<{ correlation_id: string }>(
      'SELECT correlation_id FROM workflow_runs WHERE id = $1',
      [proposal.runId],
    );
    if (run.rows[0]) return run.rows[0].correlation_id;
  }
  const created = await db.query<{ correlation_id: string }>(
    `SELECT correlation_id FROM events WHERE type = 'proposal.created' AND subject_type = 'proposal' AND subject_id = $1
      ORDER BY seq LIMIT 1`,
    [proposal.id],
  );
  return created.rows[0]?.correlation_id ?? uuidv7();
}

export interface PageContent {
  /** O HTML do artefato, como o Auditor o viu. */
  html: string;
  /** O SEO da copy aprovada de onde o HTML saiu (campos vazios viram `null`); `null` se não há copy. */
  seo: { title: string | null; description: string | null } | null;
  artifactStatus: string;
}

const blank = (value: string): string | null => (value.trim() === '' ? null : value);

/** O HTML a publicar (o artefato da proposta) e o SEO da copy que o originou. `null` se o artefato não existe ou não bate com o contrato. */
export async function loadPage(
  db: Queryable,
  productId: string,
  htmlArtifactId: string,
): Promise<PageContent | null> {
  const { rows } = await db.query<{ content: unknown; status: string }>(
    `SELECT content, status FROM artifacts WHERE id = $1 AND product_id = $2 AND kind = 'html'`,
    [htmlArtifactId, productId],
  );
  const fragment = HtmlFragment.safeParse(rows[0]?.content);
  if (!rows[0] || !fragment.success) return null;

  let seo: PageContent['seo'] = null;
  const copyId = await originatingCopyId(db, htmlArtifactId);
  if (copyId) {
    const copyRow = await db.query<{ content: unknown }>(
      `SELECT content FROM artifacts WHERE id = $1 AND product_id = $2 AND kind = 'copy'`,
      [copyId, productId],
    );
    const copy = CopyDoc.safeParse(copyRow.rows[0]?.content);
    if (copy.success) {
      seo = {
        title: blank(copy.data.seo.title_tag),
        description: blank(copy.data.seo.meta_description),
      };
    }
  }
  return { html: fragment.data.html, seo, artifactStatus: rows[0].status };
}

/** O endereço do produto na Shopify segundo o espelho: a proposta só vale se o alvo dela ainda é este. */
export async function mirrorGid(db: Queryable, productId: string): Promise<string | null> {
  const { rows } = await db.query<{ shopify_gid: string | null }>(
    'SELECT shopify_gid FROM products WHERE id = $1',
    [productId],
  );
  return rows[0]?.shopify_gid ?? null;
}

/** O produto como o Alfred o conhece, para criar o rascunho dele na loja (ADR-059): o título e se já tem endereço na Shopify. */
export async function localProduct(
  db: Queryable,
  productId: string,
): Promise<{ title: string; shopifyGid: string | null; removed: boolean } | null> {
  const { rows } = await db.query<{
    title: string;
    shopify_gid: string | null;
    removed_at: Date | null;
  }>('SELECT title, shopify_gid, removed_at FROM products WHERE id = $1', [productId]);
  const row = rows[0];
  return row
    ? { title: row.title, shopifyGid: row.shopify_gid, removed: row.removed_at !== null }
    : null;
}

export interface SnapshotRow {
  id: string;
  productId: string;
  payload: ProductSnapshotPayload;
  contentHash: string;
}

export async function loadSnapshotRow(db: Queryable, id: string): Promise<SnapshotRow | null> {
  const { rows } = await db.query<{
    id: string;
    product_id: string;
    payload: ProductSnapshotPayload;
    content_hash: string;
  }>('SELECT id, product_id, payload, content_hash FROM shopify_snapshots WHERE id = $1', [id]);
  const row = rows[0];
  return row
    ? { id: row.id, productId: row.product_id, payload: row.payload, contentHash: row.content_hash }
    : null;
}

/** O que o executor tem a fazer: propostas liberadas sem ação e ações paradas há mais de `staleSeconds`. */
export async function findWork(
  db: Queryable,
  options: { actionTypes: readonly string[]; staleSeconds: number; limit: number },
): Promise<string[]> {
  const { rows } = await db.query<{ proposal_id: string }>(
    `(SELECT p.id AS proposal_id, p.created_at AS at
        FROM proposals p
       WHERE p.status IN ('allowed', 'approved') AND p.expires_at > now() AND p.action_type = ANY($1::text[])
         AND NOT EXISTS (SELECT 1 FROM actions a WHERE a.proposal_id = p.id))
     UNION ALL
     (SELECT a.proposal_id, a.started_at AS at
        FROM actions a JOIN proposals p ON p.id = a.proposal_id
       WHERE a.status = 'started' AND p.status = 'executing' AND p.action_type = ANY($1::text[])
         AND a.started_at < now() - make_interval(secs => $2))
     ORDER BY at
     LIMIT $3`,
    [options.actionTypes, options.staleSeconds, options.limit],
  );
  return rows.map((r) => r.proposal_id);
}

// --- Escritas -------------------------------------------------------------------------------------------------------

export interface Cause {
  correlationId: string;
  /** O evento que acordou o executor, quando houve. */
  causationId: string | null;
}

/**
 * Etapa 1 do laço (ADR-036): numa transação, a proposta vira `executing` (só `mark_proposal` faz isso, e confere de novo no banco
 * que ela está liberada, dentro do prazo, sem DENY e com o kill switch abaixo de 3), a ação nasce `started` com o pedido e o
 * evento `action.started` é gravado. Se qualquer coisa falha, nada disso existe.
 */
export async function startAction(
  pool: Pool,
  input: {
    proposal: StoredProposal;
    request: Record<string, unknown>;
    cause: Cause;
    identity?: ExecutorIdentity;
  },
): Promise<string> {
  const { proposal, request, cause } = input;
  const identity = input.identity ?? X1_IDENTITY;
  return withTransaction(pool, async (tx) => {
    await markProposal(tx, proposal.id, 'executing');
    const actionId = uuidv7();
    await tx.query(
      `INSERT INTO actions (id, proposal_id, executor, idempotency_key, status, request)
       VALUES ($1, $2, $3, $4, 'started', $5::jsonb)`,
      [
        actionId,
        proposal.id,
        identity.id,
        idempotencyKeyOf(proposal.id, identity),
        JSON.stringify(request),
      ],
    );
    await emit(tx, {
      type: 'action.started',
      subject: { type: 'action', id: actionId },
      actor: identity.actor,
      payload: { actionId, proposalId: proposal.id, executor: identity.id },
      correlationId: cause.correlationId,
      causationId: cause.causationId,
      idempotencyKey: `action.started:${actionId}`,
    });
    return actionId;
  });
}

/** Grava o estado de ANTES de uma escrita (imutável): a base de toda reversão. */
export async function saveSnapshot(
  db: Queryable,
  input: { productId: string; payload: ProductSnapshotPayload; contentHash: string },
): Promise<string> {
  const id = uuidv7();
  await db.query(
    `INSERT INTO shopify_snapshots (id, product_id, reason, payload, content_hash)
     VALUES ($1, $2, 'pre_write', $3::jsonb, $4)`,
    [id, input.productId, JSON.stringify(input.payload), input.contentHash],
  );
  return id;
}

/** Como desfazer a ação (INV-003): gravado ANTES da escrita, para que uma queda no meio ainda deixe o caminho de volta. */
export async function recordRollback(
  db: Queryable,
  actionId: string,
  rollback: Record<string, unknown>,
): Promise<void> {
  const done = await db.query(
    `UPDATE actions SET rollback = $2::jsonb WHERE id = $1 AND status = 'started'`,
    [actionId, JSON.stringify(rollback)],
  );
  if (done.rowCount !== 1)
    throw new InvariantError(`a ação ${actionId} não está mais em andamento`);
}

/** Conta mais uma retomada da ação (a varredura a pegou parada) e devolve o total: uma ação que sempre trava no mesmo ponto não é retomada para sempre. */
export async function countResume(db: Queryable, actionId: string): Promise<number> {
  const { rows } = await db.query<{ n: number }>(
    `UPDATE actions
        SET response = jsonb_set(COALESCE(response, '{}'::jsonb), '{resumes}',
                                 to_jsonb(COALESCE((response ->> 'resumes')::int, 0) + 1))
      WHERE id = $1 AND status = 'started'
  RETURNING (response ->> 'resumes')::int AS n`,
    [actionId],
  );
  return rows[0]?.n ?? 0;
}

export interface Conclusion {
  actionId: string;
  proposalId: string;
  cause: Cause;
  /** Quem concluiu (padrão: o X1). */
  identity?: ExecutorIdentity;
  /**
   * O que mais precisa valer na MESMA transação da conclusão (o X5 move o vídeo de estado e emite os eventos dele aqui): ou tudo
   * existe, ou nada (INV-009).
   */
  inside?: (tx: Queryable) => Promise<void>;
}

/** Etapa 7, caso de sucesso: a ação, a proposta e os eventos viram um fato só. */
export async function finishSucceeded(
  pool: Pool,
  input: Conclusion & {
    response: Record<string, unknown>;
    rollback: Record<string, unknown>;
    externalRef: string;
    /** `shopify.publish_page` e `shopify.update_description` emitem `page.published`; a reversão, não. */
    published?: EventPayload<'page.published'> | null;
    /** Reversão: a ação desfeita e a proposta dela (ambas viram `rolled_back`). */
    reverts?: { actionId: string; proposalId: string; snapshotId: string };
  },
): Promise<void> {
  const identity = input.identity ?? X1_IDENTITY;
  await withTransaction(pool, async (tx) => {
    const done = await tx.query(
      `UPDATE actions SET status = 'succeeded', response = $2::jsonb, rollback = $3::jsonb, external_ref = $4,
              finished_at = now()
        WHERE id = $1 AND status = 'started'`,
      [
        input.actionId,
        JSON.stringify(input.response),
        JSON.stringify(input.rollback),
        input.externalRef,
      ],
    );
    if (done.rowCount !== 1) {
      throw new InvariantError(`a ação ${input.actionId} já foi concluída por outro caminho`);
    }
    await markProposal(tx, input.proposalId, 'executed');
    if (input.inside) await input.inside(tx);
    await emit(tx, {
      type: 'action.succeeded',
      subject: { type: 'action', id: input.actionId },
      actor: identity.actor,
      payload: { actionId: input.actionId, externalRef: input.externalRef },
      correlationId: input.cause.correlationId,
      causationId: input.cause.causationId,
      idempotencyKey: `action.succeeded:${input.actionId}`,
    });
    if (input.published) {
      await emit(tx, {
        type: 'page.published',
        subject: { type: 'product', id: input.published.productId },
        actor: identity.actor,
        payload: input.published,
        correlationId: input.cause.correlationId,
        causationId: input.cause.causationId,
        idempotencyKey: `page.published:${input.actionId}`,
      });
    }
    if (input.reverts) {
      const undone = await tx.query(
        `UPDATE actions SET status = 'rolled_back' WHERE id = $1 AND status = 'succeeded'`,
        [input.reverts.actionId],
      );
      if (undone.rowCount !== 1) {
        throw new InvariantError(`a ação ${input.reverts.actionId} não está mais bem-sucedida`);
      }
      await markProposal(tx, input.reverts.proposalId, 'rolled_back');
      await emit(tx, {
        type: 'action.rolled_back',
        subject: { type: 'action', id: input.reverts.actionId },
        actor: identity.actor,
        payload: { actionId: input.reverts.actionId, snapshotId: input.reverts.snapshotId },
        correlationId: input.cause.correlationId,
        causationId: input.cause.causationId,
        idempotencyKey: `action.rolled_back:${input.reverts.actionId}`,
      });
    }
  });
}

/**
 * Etapa 7, caso de falha: a ação e a proposta terminam `failed` com o motivo (texto para o dono). `restoredSnapshotId` é o
 * snapshot que a reversão AUTOMÁTICA repôs depois de uma verificação que falhou: vira também o evento `action.rolled_back`.
 */
export async function finishFailed(
  pool: Pool,
  input: Conclusion & {
    message: string;
    response: Record<string, unknown>;
    restoredSnapshotId?: string;
  },
): Promise<boolean> {
  const identity = input.identity ?? X1_IDENTITY;
  return withTransaction(pool, async (tx) => {
    const done = await tx.query(
      `UPDATE actions SET status = 'failed', error = $2, response = $3::jsonb, finished_at = now()
        WHERE id = $1 AND status = 'started'`,
      [input.actionId, input.message, JSON.stringify(input.response)],
    );
    if (done.rowCount !== 1) return false; // outro caminho já concluiu esta ação
    await markProposal(tx, input.proposalId, 'failed');
    if (input.inside) await input.inside(tx);
    await emit(tx, {
      type: 'action.failed',
      subject: { type: 'action', id: input.actionId },
      actor: identity.actor,
      payload: { actionId: input.actionId, error: input.message.slice(0, 1000) },
      correlationId: input.cause.correlationId,
      causationId: input.cause.causationId,
      idempotencyKey: `action.failed:${input.actionId}`,
    });
    if (input.restoredSnapshotId) {
      await emit(tx, {
        type: 'action.rolled_back',
        subject: { type: 'action', id: input.actionId },
        actor: identity.actor,
        payload: { actionId: input.actionId, snapshotId: input.restoredSnapshotId },
        correlationId: input.cause.correlationId,
        causationId: input.cause.causationId,
        idempotencyKey: `action.rolled_back:${input.actionId}`,
      });
    }
    return true;
  });
}
