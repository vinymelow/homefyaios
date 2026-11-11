/** Acesso administrativo ao banco de teste, só para o que o produto não faz de propósito (ex.: envelhecer uma sessão). */
import { randomUUID } from 'node:crypto';
import pg from 'pg';
import { ADMIN_DB_URL } from './env';

export async function withAdminDb<T>(work: (db: pg.Pool) => Promise<T>): Promise<T> {
  const url = new URL(ADMIN_DB_URL());
  url.pathname = `/${process.env.E2E_DB_NAME ?? ''}`;
  const db = new pg.Pool({ connectionString: url.toString(), max: 1 });
  try {
    return await work(db);
  } finally {
    await db.end();
  }
}

/** Faz a última confirmação forte de toda sessão parecer antiga: a próxima ação sensível pede a passkey de novo. */
export function expireStrongConfirmation(): Promise<void> {
  return withAdminDb(async (db) => {
    await db.query("UPDATE sessions SET last_strong_at = now() - interval '1 hour'");
  });
}

export function ledgerTypes(since: number): Promise<string[]> {
  return withAdminDb(async (db) => {
    const { rows } = await db.query<{ type: string }>(
      'SELECT type FROM events WHERE seq > $1 ORDER BY seq',
      [since],
    );
    return rows.map((r) => r.type);
  });
}

export function ledgerHead(): Promise<number> {
  return withAdminDb(async (db) => {
    const { rows } = await db.query<{ head: string }>(
      'SELECT COALESCE(max(seq), 0)::text AS head FROM events',
    );
    return Number(rows[0]?.head ?? 0);
  });
}

export function killswitchChanges(since: number): Promise<{ from: number; to: number }[]> {
  return withAdminDb(async (db) => {
    const { rows } = await db.query<{ from: number; to: number }>(
      "SELECT (payload->>'from')::int AS \"from\", (payload->>'to')::int AS \"to\" FROM events WHERE type = 'killswitch.changed' AND seq > $1 ORDER BY seq",
      [since],
    );
    return rows;
  });
}

/** Um gatilho automático subindo o kill switch por conta própria (o que o scheduler ou o executor fariam). */
export function triggerKillswitch(level: number): Promise<void> {
  return withAdminDb(async (db) => {
    await db.query(
      "SELECT * FROM raise_killswitch($1::smallint, 'gatilho automático (teste e2e)', 'system', gen_random_uuid(), gen_random_uuid())",
      [level],
    );
  });
}

/** Um evento do Ledger como o teste o lê: o suficiente para conferir tipo, assunto e a carga. */
export interface LedgerRow {
  seq: number;
  type: string;
  subjectType: string;
  subjectId: string;
  /** Quem gravou o evento: `operator`, `executor:X1`, `engine:orchestrator`, `shopify`... */
  actor: string;
  payload: Record<string, unknown>;
}

/** Os eventos do Ledger depois de `since`, em ordem, opcionalmente só de um tipo. */
export function ledgerSince(since: number, type?: string): Promise<LedgerRow[]> {
  return withAdminDb(async (db) => {
    const { rows } = await db.query<{
      seq: string;
      type: string;
      subject_type: string;
      subject_id: string;
      actor: string;
      payload: Record<string, unknown>;
    }>(
      `SELECT seq::text, type, subject_type, subject_id, actor, payload
         FROM events
        WHERE seq > $1 AND ($2::text IS NULL OR type = $2)
        ORDER BY seq`,
      [since, type ?? null],
    );
    return rows.map((r) => ({
      seq: Number(r.seq),
      type: r.type,
      subjectType: r.subject_type,
      subjectId: r.subject_id,
      actor: r.actor,
      payload: r.payload,
    }));
  });
}

/** O espelho do catálogo contado direto no banco: a prova independente do que a tela mostra. */
export function mirrorCounts(): Promise<{
  total: number;
  noHtml: number;
  noText: number;
  draft: number;
  removed: number;
  byStage: Record<string, number>;
  importedEvents: number;
}> {
  return withAdminDb(async (db) => {
    const { rows } = await db.query<{
      total: number;
      no_html: number;
      no_text: number;
      draft: number;
      removed: number;
    }>(
      `SELECT count(*) FILTER (WHERE removed_at IS NULL)::int AS total,
              count(*) FILTER (WHERE removed_at IS NULL AND NOT has_html)::int AS no_html,
              count(*) FILTER (WHERE removed_at IS NULL AND NOT has_text)::int AS no_text,
              count(*) FILTER (WHERE removed_at IS NULL AND shopify_status = 'DRAFT')::int AS draft,
              count(*) FILTER (WHERE removed_at IS NOT NULL)::int AS removed
         FROM products`,
    );
    const stages = await db.query<{ stage: string; n: number }>(
      'SELECT stage, count(*)::int AS n FROM products WHERE removed_at IS NULL GROUP BY stage',
    );
    const imported = await db.query<{ n: number }>(
      `SELECT count(*)::int AS n FROM events WHERE type = 'product.stage.changed' AND payload->>'from' IS NULL`,
    );
    const row = rows[0];
    if (!row) throw new Error('a contagem do espelho não devolveu linha');
    return {
      total: row.total,
      noHtml: row.no_html,
      noText: row.no_text,
      draft: row.draft,
      removed: row.removed,
      byStage: Object.fromEntries(stages.rows.map((s) => [s.stage, s.n])),
      importedEvents: imported.rows[0]?.n ?? 0,
    };
  });
}

/**
 * Deixa o espelho de UM produto para trás, como se a loja tivesse mudado sem a Alfred perceber: um título velho e um hash
 * de conteúdo que não bate com o da Shopify. É o que um webhook de produto perdido ou atrasado deixaria.
 */
export function makeMirrorStale(productId: string, staleTitle: string): Promise<void> {
  return withAdminDb(async (db) => {
    const { rowCount } = await db.query(
      "UPDATE products SET title = $2, content_hash = 'e2e-stale' WHERE id = $1",
      [productId, staleTitle],
    );
    if (rowCount !== 1) throw new Error(`produto ${productId} não existe no espelho`);
  });
}

/** O número do item de estoque da primeira variante do produto (o que o webhook `inventory_levels/update` carrega). */
export function inventoryItemIdOf(productId: string): Promise<number> {
  return withAdminDb(async (db) => {
    const { rows } = await db.query<{ inventory_item_gid: string }>(
      `SELECT inventory_item_gid FROM product_variants
        WHERE product_id = $1 AND inventory_item_gid IS NOT NULL AND removed_at IS NULL
        ORDER BY shopify_gid LIMIT 1`,
      [productId],
    );
    const gid = rows[0]?.inventory_item_gid;
    const id = gid ? Number(gid.split('/').at(-1)) : Number.NaN;
    if (!Number.isSafeInteger(id)) throw new Error(`produto ${productId} sem item de estoque`);
    return id;
  });
}

/** Quantas entregas de webhook da Shopify a Alfred já registrou (a deduplicação por entrega). */
export function webhookReceiptCount(): Promise<number> {
  return withAdminDb(async (db) => {
    const { rows } = await db.query<{ n: number }>(
      "SELECT count(*)::int AS n FROM webhook_receipts WHERE source = 'shopify'",
    );
    return rows[0]?.n ?? 0;
  });
}

// --- M2: o Product Engine visto direto do banco (a prova independente do que a tela mostra) ------------------------------

export interface RunRow {
  id: string;
  state: string;
  blockReason: string | null;
  currentStep: string | null;
  blockMessage: string | null;
}

/** A execução mais recente do produto (ou `null` se ainda não houve). */
export function latestRun(productId: string): Promise<RunRow | null> {
  return withAdminDb(async (db) => {
    const { rows } = await db.query<{
      id: string;
      state: string;
      block_reason: string | null;
      current_step: string | null;
      block_message: string | null;
    }>(
      `SELECT id, state, block_reason, current_step, context ->> 'blockMessage' AS block_message
         FROM workflow_runs WHERE subject_type = 'product' AND subject_id = $1
        ORDER BY started_at DESC, id DESC LIMIT 1`,
      [productId],
    );
    const row = rows[0];
    return row
      ? {
          id: row.id,
          state: row.state,
          blockReason: row.block_reason,
          currentStep: row.current_step,
          blockMessage: row.block_message,
        }
      : null;
  });
}

export function productStage(productId: string): Promise<string> {
  return withAdminDb(async (db) => {
    const { rows } = await db.query<{ stage: string }>('SELECT stage FROM products WHERE id = $1', [
      productId,
    ]);
    if (!rows[0]) throw new Error(`produto ${productId} não existe`);
    return rows[0].stage;
  });
}

export interface ProposalRow {
  id: string;
  status: string;
  actionType: string;
}

/**
 * As propostas das execuções do produto, da mais antiga para a mais nova. A da porta dos concorrentes (D-20) é do passo de pesquisa e só
 * o aceite do M5a a quer (`withCompetitors`): os fluxos que vão até a página contam a proposta de PUBLICAR.
 */
export function proposalsOf(
  productId: string,
  options: { withCompetitors?: boolean } = {},
): Promise<ProposalRow[]> {
  return withAdminDb(async (db) => {
    const { rows } = await db.query<{ id: string; status: string; action_type: string }>(
      `SELECT p.id, p.status, p.action_type
         FROM proposals p JOIN workflow_runs r ON r.id = p.run_id
        WHERE r.subject_type = 'product' AND r.subject_id = $1 ORDER BY p.created_at, p.id`,
      [productId],
    );
    return rows
      .filter((r) => options.withCompetitors || r.action_type !== 'research.approve_competitors')
      .map((r) => ({ id: r.id, status: r.status, actionType: r.action_type }));
  });
}

/** Os ids das propostas da porta dos concorrentes (D-20): os fluxos que só querem chegar à página as aprovam pela API, como o Jarvis. */
export function competitorProposalIds(): Promise<Set<string>> {
  return withAdminDb(async (db) => {
    const { rows } = await db.query<{ id: string }>(
      `SELECT id FROM proposals WHERE action_type = 'research.approve_competitors'`,
    );
    return new Set(rows.map((r) => r.id));
  });
}

/** As avaliações da política de uma proposta, na ordem (pedido e, se houve, a reavaliação da aprovação). */
export function policyDecisionsOf(
  proposalId: string,
): Promise<{ moment: string; decision: string; ruleIds: string[] }[]> {
  return withAdminDb(async (db) => {
    const { rows } = await db.query<{ moment: string; decision: string; rule_ids: string[] }>(
      'SELECT moment, decision, rule_ids FROM policy_decisions WHERE proposal_id = $1 ORDER BY evaluated_at, id',
      [proposalId],
    );
    return rows.map((r) => ({ moment: r.moment, decision: r.decision, ruleIds: r.rule_ids }));
  });
}

/** As tarefas dos agentes do produto: quem rodou, com que resultado e se foi no modo falso. */
export function agentTasksOf(
  productId: string,
): Promise<{ agent: string; status: string; simulated: boolean }[]> {
  return withAdminDb(async (db) => {
    const { rows } = await db.query<{ agent: string; status: string; simulated: boolean }>(
      // Sem sessão do SDK = modo falso (a mesma regra que a API usa para marcar "simulado").
      `SELECT agent, status, (status <> 'running' AND sdk_session_id IS NULL) AS simulated
         FROM agent_tasks WHERE product_id = $1 ORDER BY created_at, id`,
      [productId],
    );
    return rows;
  });
}

/** Os fatos ativos do produto confirmados pelo dono. */
export function operatorVerifiedFacts(
  productId: string,
): Promise<{ key: string; class: string }[]> {
  return withAdminDb(async (db) => {
    const { rows } = await db.query<{ key: string; class: string }>(
      `SELECT key, class FROM product_facts
        WHERE product_id = $1 AND verified_by = 'operator' AND superseded_by IS NULL ORDER BY key`,
      [productId],
    );
    return rows;
  });
}

// --- M3: o executor visto direto do banco -------------------------------------------------------------------------------

export interface PendingProduct {
  id: string;
  gid: string;
  title: string;
  status: 'ACTIVE' | 'DRAFT' | 'ARCHIVED';
}

/**
 * A tag de exagero que a fixture da loja falsa põe em metade dos produtos. O Auditor a veta (C1-hype) e, como o pipeline não
 * escreve tags, o produto PARA na hora com a frase do que corrigir (G-74): é o caso de teste "produto bloqueado", e quem quer
 * páginas que passam escolhe os outros.
 */
export const HYPE_TAG = 'bestseller';

/**
 * Produtos que já estão na loja, sem página (HTML) e na fila de entrada, ainda sem execução: o que o lote de páginas pendentes
 * publica. UM rascunho primeiro e o resto ativos (o lote exercita `update_description` e `publish_page`). Com `hype: true`, só os
 * que têm a tag de exagero (o Auditor os bloqueia); sem, só os que não têm.
 */
export function pendingProducts(
  limit: number,
  options: { hype?: boolean } = {},
): Promise<PendingProduct[]> {
  return withAdminDb(async (db) => {
    const eligible = `p.removed_at IS NULL AND p.shopify_gid IS NOT NULL AND NOT p.has_html AND p.stage = 'INTAKE'
          AND (p.tags @> ARRAY[$2::text]) = $3::boolean
          AND NOT EXISTS (SELECT 1 FROM workflow_runs r WHERE r.subject_type = 'product' AND r.subject_id = p.id::text)`;
    const { rows } = await db.query<{
      id: string;
      shopify_gid: string;
      title: string;
      shopify_status: PendingProduct['status'];
      first: boolean;
    }>(
      `(SELECT p.id, p.shopify_gid, p.title, p.shopify_status, true AS first FROM products p
         WHERE ${eligible} AND p.shopify_status = 'DRAFT' ORDER BY p.shopify_gid LIMIT 1)
       UNION ALL
       (SELECT p.id, p.shopify_gid, p.title, p.shopify_status, false AS first FROM products p
         WHERE ${eligible} AND p.shopify_status = 'ACTIVE' ORDER BY p.shopify_gid LIMIT $1::int - 1)
       ORDER BY first DESC, shopify_gid`,
      [limit, HYPE_TAG, options.hype === true],
    );
    return rows.map((r) => ({
      id: r.id,
      gid: r.shopify_gid,
      title: r.title,
      status: r.shopify_status,
    }));
  });
}

/**
 * Os produtos que "Reescrever a página" aceita: já na loja, sem página, na fila de entrada e ainda sem execução, em qualquer status
 * que não seja arquivado (`pendingProducts` prefere um rascunho; este não). Sem `hype`, só os sem a tag de exagero (o Auditor não
 * os bloqueia); com `hype: true`, só os que a têm (o dono pode tirá-la no admin da loja, como a frase do G-74 manda).
 */
export function productsForRewrite(
  limit: number,
  options: { hype?: boolean } = {},
): Promise<PendingProduct[]> {
  return withAdminDb(async (db) => {
    const { rows } = await db.query<{
      id: string;
      shopify_gid: string;
      title: string;
      shopify_status: PendingProduct['status'];
    }>(
      `SELECT p.id, p.shopify_gid, p.title, p.shopify_status FROM products p
        WHERE p.removed_at IS NULL AND p.shopify_gid IS NOT NULL AND NOT p.has_html
          AND p.stage = 'INTAKE' AND p.shopify_status IN ('ACTIVE', 'DRAFT')
          AND (p.tags @> ARRAY[$2::text]) = $3::boolean
          AND NOT EXISTS (SELECT 1 FROM workflow_runs r WHERE r.subject_type = 'product' AND r.subject_id = p.id::text)
        ORDER BY p.shopify_gid
        LIMIT $1::int`,
      [limit, HYPE_TAG, options.hype === true],
    );
    return rows.map((r) => ({
      id: r.id,
      gid: r.shopify_gid,
      title: r.title,
      status: r.shopify_status,
    }));
  });
}

export interface ActionInfo {
  id: string;
  proposalId: string;
  actionType: string;
  status: string;
  executor: string;
  error: string | null;
  failureCode: string | null;
  /** O que a ação guardou para se desfazer: `shopify.restore_product` (a ação escreveu) ou outro. */
  rollbackKind: string | null;
  rollbackSnapshotId: string | null;
}

/** As ações do executor sobre o produto, da mais antiga para a mais nova (inclui as reversões). */
export function actionsOf(productId: string): Promise<ActionInfo[]> {
  return withAdminDb(async (db) => {
    const { rows } = await db.query<{
      id: string;
      proposal_id: string;
      action_type: string;
      status: string;
      executor: string;
      error: string | null;
      failure_code: string | null;
      rollback_kind: string | null;
      rollback_snapshot_id: string | null;
    }>(
      `SELECT a.id, a.proposal_id, p.action_type, a.status, a.executor, a.error,
              a.response -> 'failure' ->> 'code' AS failure_code,
              a.rollback ->> 'kind' AS rollback_kind, a.rollback ->> 'snapshotId' AS rollback_snapshot_id
         FROM actions a JOIN proposals p ON p.id = a.proposal_id
        WHERE p.target ->> 'productId' = $1
        ORDER BY a.started_at, a.id`,
      [productId],
    );
    return rows.map((r) => ({
      id: r.id,
      proposalId: r.proposal_id,
      actionType: r.action_type,
      status: r.status,
      executor: r.executor,
      error: r.error,
      failureCode: r.failure_code,
      rollbackKind: r.rollback_kind,
      rollbackSnapshotId: r.rollback_snapshot_id,
    }));
  });
}

export interface SnapshotInfo {
  id: string;
  reason: string;
  contentHash: string;
  descriptionHtml: string;
  seoTitle: string | null;
  seoDescription: string | null;
}

/** Os snapshots da loja guardados para o produto (`initial`, `nightly` e os `pre_write` do executor), do mais antigo. */
export function snapshotsOf(productId: string): Promise<SnapshotInfo[]> {
  return withAdminDb(async (db) => {
    const { rows } = await db.query<{
      id: string;
      reason: string;
      content_hash: string;
      description_html: string | null;
      seo_title: string | null;
      seo_description: string | null;
    }>(
      `SELECT id, reason, content_hash, payload ->> 'descriptionHtml' AS description_html,
              payload -> 'seo' ->> 'title' AS seo_title, payload -> 'seo' ->> 'description' AS seo_description
         FROM shopify_snapshots WHERE product_id = $1 ORDER BY taken_at, id`,
      [productId],
    );
    return rows.map((r) => ({
      id: r.id,
      reason: r.reason,
      contentHash: r.content_hash,
      descriptionHtml: r.description_html ?? '',
      seoTitle: r.seo_title,
      seoDescription: r.seo_description,
    }));
  });
}

/** O espelho de UM produto, como o banco o tem agora (o que o Pipeline mostra). */
export function productMirror(
  productId: string,
): Promise<{ stage: string; hasHtml: boolean; status: string | null; gid: string | null }> {
  return withAdminDb(async (db) => {
    const { rows } = await db.query<{
      stage: string;
      has_html: boolean;
      shopify_status: string | null;
      shopify_gid: string | null;
    }>('SELECT stage, has_html, shopify_status, shopify_gid FROM products WHERE id = $1', [
      productId,
    ]);
    const row = rows[0];
    if (!row) throw new Error(`produto ${productId} não existe`);
    return {
      stage: row.stage,
      hasHtml: row.has_html,
      status: row.shopify_status,
      gid: row.shopify_gid,
    };
  });
}

/** Quantas ações do executor terminaram em algum destes estados (ex.: `succeeded` e `rolled_back` são as que escreveram). */
/**
 * As propostas de criar o RASCUNHO de um produto (ADR-059) por estado. Um produto enviado por link num marco anterior e aprovado
 * pelo dono tem o rascunho criado na loja assim que o executor liga: os specs que contam escritas descontam essas.
 */
export function draftProposalCount(statuses: string[]): Promise<number> {
  return withAdminDb(async (db) => {
    const { rows } = await db.query<{ n: number }>(
      `SELECT count(*)::int AS n FROM proposals
        WHERE action_type = 'shopify.create_draft_product' AND status::text = ANY($1::text[])`,
      [statuses],
    );
    return rows[0]?.n ?? 0;
  });
}

export function actionCount(statuses: string[]): Promise<number> {
  return withAdminDb(async (db) => {
    const { rows } = await db.query<{ n: number }>(
      'SELECT count(*)::int AS n FROM actions WHERE status = ANY($1::text[])',
      [statuses],
    );
    return rows[0]?.n ?? 0;
  });
}

/** Propostas com mais de uma ação: nunca deve haver (uma proposta tem UMA ação, a chave de idempotência do X1). */
export function proposalsWithManyActions(): Promise<string[]> {
  return withAdminDb(async (db) => {
    const { rows } = await db.query<{ proposal_id: string }>(
      'SELECT proposal_id FROM actions GROUP BY proposal_id HAVING count(*) > 1',
    );
    return rows.map((r) => r.proposal_id);
  });
}

/** As tags do produto no espelho (o que o agendador leu da loja). */
export function productTags(productId: string): Promise<string[]> {
  return withAdminDb(async (db) => {
    const { rows } = await db.query<{ tags: string[] }>('SELECT tags FROM products WHERE id = $1', [
      productId,
    ]);
    if (!rows[0]) throw new Error(`produto ${productId} não existe`);
    return rows[0].tags;
  });
}

// --- M4: o WhatsApp e a voz ------------------------------------------------------------------------------------------------

/** Uma mensagem da conversa com o dono (`messages`), como o teste a lê direto do banco. */
export interface OwnerMessageRow {
  id: string;
  direction: 'in' | 'out';
  kind: string;
  status: string;
  severity: string;
  body: string | null;
  /** O código do cartão a que a mensagem se refere (o "#214"), se houver. */
  approvalCode: number | null;
  command: string | null;
  ignoredReason: string | null;
  sendAfter: Date | null;
  sentAt: Date | null;
  createdAt: Date;
}

export function ownerMessages(since: Date = new Date(0)): Promise<OwnerMessageRow[]> {
  return withAdminDb(async (db) => {
    const { rows } = await db.query<{
      id: string;
      direction: 'in' | 'out';
      kind: string;
      status: string;
      severity: string;
      body: string | null;
      short_code: number | null;
      command: string | null;
      ignored_reason: string | null;
      send_after: Date | null;
      sent_at: Date | null;
      created_at: Date;
    }>(
      `SELECT m.id, m.direction, m.kind, m.status, m.severity, m.body, a.short_code,
              m.parsed_command ->> 'kind' AS command, m.ignored_reason, m.send_after, m.sent_at, m.created_at
         FROM messages m LEFT JOIN approvals a ON a.id = m.approval_id
        WHERE m.created_at >= $1
        ORDER BY m.created_at, m.id`,
      [since],
    );
    return rows.map((r) => ({
      id: r.id,
      direction: r.direction,
      kind: r.kind,
      status: r.status,
      severity: r.severity,
      body: r.body,
      approvalCode: r.short_code,
      command: r.command,
      ignoredReason: r.ignored_reason,
      sendAfter: r.send_after,
      sentAt: r.sent_at,
      createdAt: r.created_at,
    }));
  });
}

/**
 * O dia começa limpo: os cartões que marcos anteriores deixaram esperando uma janela dos cartões deixam de contar na cota de cinco por
 * dia (`skipped` é um estado final que o próprio produto usa para "o cartão não precisa mais sair"). Devolve quantos descartou.
 */
export function discardQueuedCards(): Promise<number> {
  return withAdminDb(async (db) => {
    const result = await db.query(
      `UPDATE messages SET status = 'skipped'
        WHERE direction = 'out' AND kind = 'card' AND status = 'queued'`,
    );
    return result.rowCount ?? 0;
  });
}

/**
 * A janela dos cartões chega: os cartões `codes` que o planejador programou para a próxima janela (18:30 ou 20:00, fuso do dono)
 * passam a estar "no horário". Os processos não têm relógio injetável, então o teste adianta o relógio da MENSAGEM (`send_after`) e
 * o do JOB dela na fila (`start_after`), que em produção são o mesmo instante e disparam sozinhos na janela; o planejador, a cota
 * e o enviador continuam sendo os de verdade. Devolve quantas mensagens liberou.
 */
export function releaseDeferredCards(codes: number[]): Promise<number> {
  return withAdminDb(async (db) => {
    const released = await db.query<{ id: string }>(
      `UPDATE messages m SET send_after = now()
         FROM approvals a
        WHERE a.id = m.approval_id AND a.short_code = ANY($1::int[])
          AND m.direction = 'out' AND m.kind = 'card' AND m.status = 'queued' AND m.send_after > now()
        RETURNING m.id::text AS id`,
      [codes],
    );
    if (released.rows.length > 0) {
      await db.query(
        `UPDATE pgboss.job SET start_after = now()
          WHERE name = 'executor.x3' AND state = 'created' AND start_after > now()
            AND data ->> 'messageId' = ANY($1::text[])`,
        [released.rows.map((r) => r.id)],
      );
    }
    return released.rows.length;
  });
}

export interface ApprovalRow {
  code: number;
  decision: 'approve' | 'reject' | 'defer' | null;
  decidedVia: 'whatsapp' | 'jarvis' | 'voice' | null;
  /** O estado da proposta (`awaiting_approval`, `approved`, `rejected`, `executed`...). */
  proposalStatus: string;
}

export function approvalsByCode(codes: number[]): Promise<ApprovalRow[]> {
  return withAdminDb(async (db) => {
    const { rows } = await db.query<{
      short_code: number;
      decision: ApprovalRow['decision'];
      decided_via: ApprovalRow['decidedVia'];
      status: string;
    }>(
      `SELECT a.short_code, a.decision, a.decided_via, p.status
         FROM approvals a JOIN proposals p ON p.id = a.proposal_id
        WHERE a.short_code = ANY($1::int[])
        ORDER BY a.short_code`,
      [codes],
    );
    return rows.map((r) => ({
      code: r.short_code,
      decision: r.decision,
      decidedVia: r.decided_via,
      proposalStatus: r.status,
    }));
  });
}

export interface VoiceCallRow {
  id: string;
  externalCallId: string | null;
  mode: string;
  endedBy: string | null;
  seconds: number | null;
  costUsdMicros: number | null;
  expiresAt: Date;
}

export function voiceCalls(): Promise<VoiceCallRow[]> {
  return withAdminDb(async (db) => {
    const { rows } = await db.query<{
      id: string;
      external_call_id: string | null;
      mode: string;
      ended_by: string | null;
      seconds: number | null;
      cost_usd_micros: string | null;
      expires_at: Date;
    }>(
      `SELECT id, external_call_id, mode, ended_by, seconds, cost_usd_micros::text, expires_at
         FROM voice_calls ORDER BY created_at`,
    );
    return rows.map((r) => ({
      id: r.id,
      externalCallId: r.external_call_id,
      mode: r.mode,
      endedBy: r.ended_by,
      seconds: r.seconds,
      costUsdMicros: r.cost_usd_micros === null ? null : Number(r.cost_usd_micros),
      expiresAt: r.expires_at,
    }));
  });
}

/** Os gastos de um provedor no `cost_ledger` (a voz entra como `ultravox`, `voice`). */
export function costRowsOf(provider: string): Promise<{ kind: string; costUsdMicros: number }[]> {
  return withAdminDb(async (db) => {
    const { rows } = await db.query<{ kind: string; cost_usd_micros: string }>(
      'SELECT kind, cost_usd_micros::text FROM cost_ledger WHERE provider = $1 ORDER BY ts',
      [provider],
    );
    return rows.map((r) => ({ kind: r.kind, costUsdMicros: Number(r.cost_usd_micros) }));
  });
}

export function limitValue(key: string): Promise<number | null> {
  return withAdminDb(async (db) => {
    const { rows } = await db.query<{ value: string }>(
      'SELECT value::text FROM limits WHERE key = $1',
      [key],
    );
    return rows[0] ? Number(rows[0].value) : null;
  });
}

/** Quando o evento aconteceu, para medir quanto o sistema levou para reagir. */
export function ledgerTimes(
  since: number,
  type: string,
): Promise<{ seq: number; ts: Date; payload: Record<string, unknown> }[]> {
  return withAdminDb(async (db) => {
    const { rows } = await db.query<{
      seq: string;
      ts: Date;
      payload: Record<string, unknown>;
    }>('SELECT seq::text, ts, payload FROM events WHERE seq > $1 AND type = $2 ORDER BY seq', [
      since,
      type,
    ]);
    return rows.map((r) => ({ seq: Number(r.seq), ts: r.ts, payload: r.payload }));
  });
}

/**
 * Só para DIAGNÓSTICO quando uma mensagem esperada não sai: o que a caixa de saída ainda não enviou e como estão os jobs do X3.
 * Vai na mensagem de erro do teste (o banco do teste some no fim da execução).
 */
/**
 * O planejador dos avisos terminou? Todo `approval.requested` já foi despachado e a fila `channels.outbound` não tem nada esperando,
 * rodando ou em nova tentativa (ela tenta de novo com espera crescente: um cronômetro curto fecha a conta no meio do caminho).
 */
export function plannerIdle(): Promise<boolean> {
  return withAdminDb(async (db) => {
    const { rows } = await db.query<{ undispatched: number; pending: number }>(
      `SELECT (SELECT count(*)::int FROM events e
                WHERE e.type = 'approval.requested'
                  AND NOT EXISTS (SELECT 1 FROM event_dispatch d WHERE d.event_seq = e.seq)) AS undispatched,
              (SELECT count(*)::int FROM pgboss.job
                WHERE name = 'channels.outbound' AND state IN ('created', 'retry', 'active')) AS pending`,
    );
    return rows[0]?.undispatched === 0 && rows[0]?.pending === 0;
  });
}

export function outboxDiagnostics(): Promise<string> {
  return withAdminDb(async (db) => {
    const pending = await db.query<Record<string, unknown>>(
      `SELECT m.kind, m.status, m.attempts, m.send_after, m.last_error, m.created_at, a.short_code, left(m.body, 70) AS body
         FROM messages m LEFT JOIN approvals a ON a.id = m.approval_id
        WHERE m.direction = 'out' AND m.status <> 'sent' ORDER BY m.created_at`,
    );
    const jobs = await db.query<Record<string, unknown>>(
      `SELECT state, count(*)::int AS n, min(start_after) AS first_start, max(retry_count) AS retries
         FROM pgboss.job WHERE name = 'executor.x3' GROUP BY state ORDER BY state`,
    );
    return `caixa de saída não enviada: ${JSON.stringify(pending.rows)}\njobs do X3: ${JSON.stringify(jobs.rows)}`;
  });
}

/**
 * Só para DIAGNÓSTICO quando um fluxo para sem motivo à vista: as filas do pg-boss (por nome e estado, e o que ainda não terminou),
 * as propostas do produto com as decisões de política e os últimos eventos do Ledger. Vai na mensagem de erro do teste (o banco do
 * teste some no fim da execução).
 */
export function pipelineDiagnostics(productId: string | null): Promise<string> {
  return withAdminDb(async (db) => {
    const byState = await db.query<Record<string, unknown>>(
      `SELECT name, state, count(*)::int AS n, max(retry_count) AS retries
         FROM pgboss.job GROUP BY name, state ORDER BY name, state`,
    );
    const open = await db.query<Record<string, unknown>>(
      `SELECT name, state, retry_count, start_after, created_on, left(output::text, 160) AS output
         FROM pgboss.job WHERE state <> 'completed' ORDER BY created_on DESC LIMIT 20`,
    );
    const proposals =
      productId === null
        ? { rows: [] }
        : await db.query<Record<string, unknown>>(
            `SELECT p.id, p.action_type, p.status::text AS status, p.proposed_by, p.created_at,
                    (SELECT json_agg(json_build_object('moment', d.moment, 'decision', d.decision, 'rules', d.rule_ids) ORDER BY d.evaluated_at)
                       FROM policy_decisions d WHERE d.proposal_id = p.id) AS decisions
               FROM proposals p WHERE p.target ->> 'productId' = $1 ORDER BY p.created_at DESC LIMIT 10`,
            [productId],
          );
    const events = await db.query<Record<string, unknown>>(
      `SELECT seq, ts, type, actor, subject_type || ':' || left(subject_id, 12) AS subject FROM events ORDER BY seq DESC LIMIT 25`,
    );
    // O predicado exato do fetch do pg-boss (`state < 'active'`, `NOT blocked`, `start_after <= job_now()`) sobre o que ficou esperando.
    const fetchable = await db.query<Record<string, unknown>>(
      `SELECT name, state, blocked, policy, singleton_key IS NOT NULL AS has_key, group_id IS NOT NULL AS has_group,
              start_after <= pgboss.job_now() AS due, count(*)::int AS n, min(created_on) AS oldest
         FROM pgboss.job WHERE state < 'active' GROUP BY 1, 2, 3, 4, 5, 6, 7 ORDER BY name`,
    );
    const clocks = await db.query<Record<string, unknown>>(
      'SELECT pgboss.job_now() AS job_now, now() AS now, clock_timestamp() AS clock',
    );
    const queues = await db.query<Record<string, unknown>>(
      `SELECT name, policy, retry_limit, expire_seconds FROM pgboss.queue WHERE name IN ('executor.run', 'orchestrator.events') ORDER BY name`,
    );
    const killswitch = await db.query<Record<string, unknown>>('SELECT * FROM killswitch LIMIT 3');
    // Quem está conectado e esperando o quê: um worker parado sem erro costuma ser uma conexão presa numa espera ou num bloqueio.
    const sessions = await db.query<Record<string, unknown>>(
      `SELECT pid, usename, application_name AS app, state, wait_event_type AS wtype, wait_event AS wevent,
              round(extract(epoch FROM now() - state_change))::int AS secs, pg_blocking_pids(pid) AS blocked_by,
              left(regexp_replace(query, '\\s+', ' ', 'g'), 110) AS query
         FROM pg_stat_activity WHERE datname = current_database() AND pid <> pg_backend_pid() AND backend_type = 'client backend'
        ORDER BY application_name, state, secs DESC`,
    );
    return [
      `jobs à espera (predicado do fetch): ${JSON.stringify(fetchable.rows)}`,
      `relógios: ${JSON.stringify(clocks.rows)}`,
      `filas: ${JSON.stringify(queues.rows)}`,
      `kill switch: ${JSON.stringify(killswitch.rows)}`,
      `conexões: ${JSON.stringify(sessions.rows)}`,
      `filas por estado: ${JSON.stringify(byState.rows)}`,
      `jobs não concluídos: ${JSON.stringify(open.rows)}`,
      `propostas do produto: ${JSON.stringify(proposals.rows)}`,
      `últimos eventos: ${JSON.stringify(events.rows)}`,
    ].join('\n');
  });
}

// --- M5: os criativos vistos direto do banco ----------------------------------------------------------------------------

/** Um vídeo da rodada como o banco o guarda: a verdade independente do que o Jarvis mostra. */
export interface CreativeRow {
  id: string;
  productId: string;
  name: string;
  status: string;
  provider: string;
  conceptId: string;
  hookId: string;
  productionMode: string;
  lengthSeconds: number;
  estimateUsdMicros: number;
  costUsdMicros: number | null;
  checksPassed: boolean | null;
  auditVerdict: string | null;
  rejectedBy: string | null;
  failureCode: string | null;
  failureMessage: string | null;
  mediaUri: string | null;
  mediaSha256: string | null;
  mediaBytes: number | null;
  proposalId: string | null;
  providerJobId: string | null;
  reviewedVia: string | null;
  sampleReason: string | null;
}

/** Os vídeos (de um produto, ou todos), na ordem em que foram planejados. */
export function creativesOf(productId?: string): Promise<CreativeRow[]> {
  return withAdminDb(async (db) => {
    const { rows } = await db.query<{
      id: string;
      product_id: string;
      name: string;
      status: string;
      provider: string;
      concept_id: string;
      hook_id: string;
      production_mode: string;
      length_s: number;
      estimate_usd_micros: string;
      cost_usd_micros: string | null;
      checks_passed: boolean | null;
      audit_verdict: string | null;
      rejected_by: string | null;
      failure_code: string | null;
      failure_message: string | null;
      media_uri: string | null;
      media_sha256: string | null;
      media_bytes: string | null;
      proposal_id: string | null;
      provider_job_id: string | null;
      reviewed_via: string | null;
      sample_reason: string | null;
    }>(
      `SELECT id, product_id, name, status, provider, concept_id, hook_id, production_mode,
              (script -> 'video_brief' ->> 'length_s')::int AS length_s,
              estimate_usd_micros::text, cost_usd_micros::text, checks_passed, audit_verdict, rejected_by,
              failure_code, failure_message, media_uri, media_sha256, media_bytes::text, proposal_id::text,
              provider_job_id, reviewed_via, sample_reason
         FROM creatives
        WHERE ($1::uuid IS NULL OR product_id = $1::uuid)
        ORDER BY created_at, concept_id, hook_id`,
      [productId ?? null],
    );
    return rows.map((r) => ({
      id: r.id,
      productId: r.product_id,
      name: r.name,
      status: r.status,
      provider: r.provider,
      conceptId: r.concept_id,
      hookId: r.hook_id,
      productionMode: r.production_mode,
      lengthSeconds: r.length_s,
      estimateUsdMicros: Number(r.estimate_usd_micros),
      costUsdMicros: r.cost_usd_micros === null ? null : Number(r.cost_usd_micros),
      checksPassed: r.checks_passed,
      auditVerdict: r.audit_verdict,
      rejectedBy: r.rejected_by,
      failureCode: r.failure_code,
      failureMessage: r.failure_message,
      mediaUri: r.media_uri,
      mediaSha256: r.media_sha256,
      mediaBytes: r.media_bytes === null ? null : Number(r.media_bytes),
      proposalId: r.proposal_id,
      providerJobId: r.provider_job_id,
      reviewedVia: r.reviewed_via,
      sampleReason: r.sample_reason,
    }));
  });
}

/** O que o `cost_ledger` guarda por provedor e tipo: quantos lançamentos e a soma em micro-dólares (INV-010). */
export function costSummary(): Promise<
  { provider: string; kind: string; entries: number; costUsdMicros: number }[]
> {
  return withAdminDb(async (db) => {
    const { rows } = await db.query<{
      provider: string;
      kind: string;
      entries: string;
      cost: string;
    }>(
      `SELECT provider, kind, count(*)::text AS entries, COALESCE(sum(cost_usd_micros), 0)::text AS cost
         FROM cost_ledger GROUP BY provider, kind ORDER BY provider, kind`,
    );
    return rows.map((r) => ({
      provider: r.provider,
      kind: r.kind,
      entries: Number(r.entries),
      costUsdMicros: Number(r.cost),
    }));
  });
}

/** As ações de um executor (X1 a X5) como o banco as guarda: o pedido ao mundo, o que o mundo respondeu e como desfazer (INV-003). */
export function actionsByExecutor(executor: string): Promise<
  {
    status: string;
    idempotencyKey: string;
    externalRef: string | null;
    rollbackKind: string | null;
    rollbackObjectKey: string | null;
    creativeId: string | null;
  }[]
> {
  return withAdminDb(async (db) => {
    const { rows } = await db.query<{
      status: string;
      idempotency_key: string;
      external_ref: string | null;
      rollback_kind: string | null;
      rollback_object_key: string | null;
      creative_id: string | null;
    }>(
      `SELECT status, idempotency_key, external_ref, rollback ->> 'kind' AS rollback_kind,
              rollback ->> 'objectKey' AS rollback_object_key, request #>> '{target,creativeId}' AS creative_id
         FROM actions WHERE executor = $1 ORDER BY started_at, id`,
      [executor],
    );
    return rows.map((r) => ({
      status: r.status,
      idempotencyKey: r.idempotency_key,
      externalRef: r.external_ref,
      rollbackKind: r.rollback_kind,
      rollbackObjectKey: r.rollback_object_key,
      creativeId: r.creative_id,
    }));
  });
}

// --- Descoberta de produtos (M5a, T-526) -----------------------------------------------------------------------------

export interface DiscoveryBatchRow {
  id: string;
  trigger: string;
  status: string;
  found: number;
  recommended: number;
  shortReason: string | null;
}

/** Os lotes de descoberta, do mais novo para o mais antigo. */
export function discoveryBatches(): Promise<DiscoveryBatchRow[]> {
  return withAdminDb(async (db) => {
    const { rows } = await db.query<{
      id: string;
      trigger_kind: string;
      status: string;
      found: number;
      recommended: number;
      short_reason: string | null;
    }>(
      `SELECT id, trigger_kind, status, found, recommended, short_reason
         FROM discovery_batches ORDER BY opened_at DESC, id DESC`,
    );
    return rows.map((r) => ({
      id: r.id,
      trigger: r.trigger_kind,
      status: r.status,
      found: r.found,
      recommended: r.recommended,
      shortReason: r.short_reason,
    }));
  });
}

export interface DiscoveryCandidateRow {
  id: string;
  title: string;
  status: string;
  score: number | null;
  sourceUrls: string[];
  reason: string;
  productId: string | null;
}

/** Os candidatos de um lote (e o produto que nasceu da escolha do dono, se houve). */
export function discoveryCandidatesOf(batchId: string): Promise<DiscoveryCandidateRow[]> {
  return withAdminDb(async (db) => {
    const { rows } = await db.query<{
      id: string;
      title: string;
      status: string;
      score: number | null;
      source_urls: string[];
      reason: string;
      product_id: string | null;
    }>(
      `SELECT c.id, c.title, c.status, c.score, c.source_urls, c.reason, s.product_id
         FROM discovery_candidates c LEFT JOIN discovery_selections s ON s.candidate_id = c.id
        WHERE c.batch_id = $1 ORDER BY c.created_at, c.id`,
      [batchId],
    );
    return rows.map((r) => ({
      id: r.id,
      title: r.title,
      status: r.status,
      score: r.score,
      sourceUrls: r.source_urls,
      reason: r.reason,
      productId: r.product_id,
    }));
  });
}

export interface EvidencePackRow {
  version: number;
  phase: string;
  candidateUrls: string[];
  competitorUrls: string[];
}

/** Os pacotes do A2 do produto: a lista (fase `candidates`) e, depois da porta, a extração (fase `extracted`). */
export function evidencePacksOf(productId: string): Promise<EvidencePackRow[]> {
  return withAdminDb(async (db) => {
    const { rows } = await db.query<{ version: number; content: Record<string, unknown> }>(
      `SELECT version, content FROM artifacts
        WHERE product_id = $1 AND kind = 'evidence_pack' ORDER BY version`,
      [productId],
    );
    const urls = (value: unknown): string[] =>
      Array.isArray(value) ? value.map((v) => String((v as { url?: unknown }).url)) : [];
    return rows.map((r) => ({
      version: r.version,
      phase: String(r.content.phase),
      candidateUrls: urls(r.content.candidates),
      competitorUrls: urls(r.content.competitors),
    }));
  });
}

/** A escolha do dono no cartão dos concorrentes: a lista que ele viu e os números que marcou (`null` = todos). */
export function competitorChoiceOf(
  productId: string,
): Promise<{ status: string; urls: string[]; selection: number[] | null } | null> {
  return withAdminDb(async (db) => {
    const { rows } = await db.query<{
      status: string;
      payload: { urls?: string[] };
      selection: number[] | null;
    }>(
      `SELECT p.status::text AS status, p.payload, a.selection
         FROM proposals p
         JOIN workflow_runs r ON r.id = p.run_id
         LEFT JOIN approvals a ON a.proposal_id = p.id
        WHERE r.subject_type = 'product' AND r.subject_id = $1 AND p.action_type = 'research.approve_competitors'
        ORDER BY p.created_at DESC, p.id DESC LIMIT 1`,
      [productId],
    );
    const row = rows[0];
    return row
      ? { status: row.status, urls: row.payload.urls ?? [], selection: row.selection }
      : null;
  });
}

export interface PageAssetRow {
  id: string;
  productId: string;
  slot: string;
  kind: string;
  status: string;
  provenance: string;
  provider: string;
  width: number;
  height: number;
  referenceUrl: string;
  estimateUsdMicros: number;
  costUsdMicros: number | null;
  mediaUri: string | null;
  mediaSha256: string | null;
  mediaBytes: number | null;
  mediaType: string | null;
  mediaWidth: number | null;
  mediaHeight: number | null;
  proposalId: string | null;
  failureCode: string | null;
}

/** Os ativos da página (de um produto, ou todos), na ordem do roteiro (M5b). */
export function pageAssetsOf(productId?: string): Promise<PageAssetRow[]> {
  return withAdminDb(async (db) => {
    const { rows } = await db.query(
      `SELECT id, product_id, slot, kind, status, provenance, provider, width, height, reference_url,
              estimate_usd_micros::float8 AS estimate, cost_usd_micros::float8 AS cost, media_uri, media_sha256,
              media_bytes::float8 AS bytes, media_type, media_width, media_height, proposal_id, failure_code
         FROM page_assets WHERE ($1::uuid IS NULL OR product_id = $1) ORDER BY created_at, slot`,
      [productId ?? null],
    );
    return rows.map((r): PageAssetRow => ({
      id: r.id,
      productId: r.product_id,
      slot: r.slot,
      kind: r.kind,
      status: r.status,
      provenance: r.provenance,
      provider: r.provider,
      width: r.width,
      height: r.height,
      referenceUrl: r.reference_url,
      estimateUsdMicros: Number(r.estimate),
      costUsdMicros: r.cost === null ? null : Number(r.cost),
      mediaUri: r.media_uri,
      mediaSha256: r.media_sha256,
      mediaBytes: r.bytes === null ? null : Number(r.bytes),
      mediaType: r.media_type,
      mediaWidth: r.media_width,
      mediaHeight: r.media_height,
      proposalId: r.proposal_id,
      failureCode: r.failure_code,
    }));
  });
}

/** O que a imagem custou no livro, por ativo (`ref_type = 'page_asset'`), em micro-dólares (M5b). */
export function pageAssetCosts(): Promise<
  { assetId: string; kind: string; costUsdMicros: number }[]
> {
  return withAdminDb(async (db) => {
    const { rows } = await db.query(
      `SELECT ref_id, kind, cost_usd_micros::float8 AS cost FROM cost_ledger WHERE ref_type = 'page_asset' ORDER BY ts, id`,
    );
    return rows.map((r) => ({
      assetId: r.ref_id as string,
      kind: r.kind as string,
      costUsdMicros: Number(r.cost),
    }));
  });
}

// --- M6: anúncios em modo sombra (ADR-047) ----------------------------------------------------------------------------------

/**
 * Um produto já com a página no ar e DOIS criativos aprovados (conceitos c1 e c2), no estágio `AD_TEST_READY`: o ponto em que o dono pede o
 * plano de teste. Semeado pelo administrador, com o `product.submitted` no Ledger (o A7 lê o envio) e preço, custo e frete para a margem.
 * O caminho até aqui (envio, página, 30 vídeos) já foi provado pelos marcos M2 a M5; repeti-lo custaria 20 minutos sem provar nada novo.
 */
export function seedAdReadyProduct(title: string): Promise<{ productId: string }> {
  return withAdminDb(async (db) => {
    const productId = randomUUID();
    const client = await db.connect();
    try {
      await client.query('BEGIN');
      await client.query(
        `INSERT INTO products (id, title, stage, price_cents, unit_cost_cents, shipping_cost_cents)
         VALUES ($1, $2, 'AD_TEST_READY', 2990, 640, 300)`,
        [productId, title],
      );
      const intake = {
        sourceUrl: 'https://supplier.example/item/fridge-rack',
        supplier: 'cj',
        market: 'US',
        notes: 'e2e',
        unitCostCents: 640,
        sourceMode: 'owner_submission',
        discovery: null,
      };
      // O envio é um evento de verdade, e o orquestrador abriria o fluxo de VENDA para ele. Este produto já passou por esse fluxo: antes do
      // evento, na mesma transação, entra a execução de venda já CONCLUÍDA que o cita, e o orquestrador responde "já iniciada" (G-31).
      const submitted = randomUUID();
      const version = await client.query<{ version: string; hash: string }>(
        `SELECT version, hash FROM playbook_versions WHERE playbook_id = 'PLB-SALES-001' ORDER BY first_seen_at DESC LIMIT 1`,
      );
      const playbook = version.rows[0];
      if (!playbook) throw new Error('o playbook de venda não está registrado');
      await client.query(
        `INSERT INTO workflow_runs (id, playbook_id, playbook_version, playbook_hash, subject_type, subject_id, state, context,
                                    correlation_id, started_at, ended_at)
         VALUES ($1, 'PLB-SALES-001', $2, $3, 'product', $4, 'done', $5::jsonb, $6, now(), now())`,
        [
          randomUUID(),
          playbook.version,
          playbook.hash,
          productId,
          JSON.stringify({ intake, startedByEvent: submitted }),
          randomUUID(),
        ],
      );
      await client.query(
        `SELECT out_seq FROM append_event($1::uuid, 'product.submitted', 'product', $2, 'operator', $3::uuid, NULL, NULL, $4::jsonb)`,
        [submitted, productId, randomUUID(), JSON.stringify(intake)],
      );
      const brief = randomUUID();
      await client.query(
        `INSERT INTO artifacts (id, product_id, kind, version, status, content, content_hash)
         VALUES ($1, $2, 'copy', 1, 'audited', '{}'::jsonb, $3)`,
        [brief, productId, 'b'.repeat(64)],
      );
      // As linhas dos criativos aprovados: a máquina de estados do banco já foi provada nos testes dele; aqui só importa o estado final.
      await client.query(`SET LOCAL session_replication_role = 'replica'`);
      for (const concept of ['c1', 'c2']) {
        const proposalId = randomUUID();
        const creativeId = randomUUID();
        await client.query(
          `INSERT INTO proposals (id, proposed_by, action_type, target, payload, rationale, risk, money_at_risk_cents, expires_at)
           VALUES ($1, 'system', 'video.generate', '{}', '{}', 'e2e', 'low', 0, now() + interval '1 day')`,
          [proposalId],
        );
        await client.query(
          `INSERT INTO creatives (id, product_id, brief_artifact_id, sprint_id, concept_id, hook_id, name, angle, format, persona, setting,
                                  proof_type, production_mode, ai_generated, ai_disclosure, script, provider, estimate_usd_micros, client_ref,
                                  status, proposal_id, media_uri, media_sha256, media_bytes, media_type, media, cost_usd_micros, generated_at,
                                  checks, checks_passed, checked_at, audit_verdict, audited_at, review_decision, reviewed_at, reviewed_via)
           VALUES ($1, $2, $3, 's-e2e', $4, 'h1', $5, 'a', 'f', 'p', 's', 'pt', 'PRODUCT_DEMO', true, true, '{}'::jsonb, 'fake', 0, $6,
                   'approved', $7, 'r2:videos/e2e.mp4', $8, 1000, 'video/mp4', '{}'::jsonb, 0, now(),
                   '[]'::jsonb, true, now(), 'PASS', now(), 'approve', now(), 'owner')`,
          [
            creativeId,
            productId,
            brief,
            concept,
            `e2e_${concept}_h1`,
            `ref-${creativeId}`,
            proposalId,
            'a'.repeat(64),
          ],
        );
      }
      await client.query('COMMIT');
    } catch (error) {
      await client.query('ROLLBACK');
      throw error;
    } finally {
      client.release();
    }
    return { productId };
  });
}

/** Define os parâmetros do dono em `limits` (o que a tela dos tetos faz com a passkey; aqui direto, para não repetir o fluxo do M4/M5). */
export function setAdLimits(limits: Record<string, number>): Promise<void> {
  return withAdminDb(async (db) => {
    for (const [key, value] of Object.entries(limits)) {
      await db.query(
        `INSERT INTO limits (key, value, updated_by) VALUES ($1, $2, 'operator')
         ON CONFLICT (key) DO UPDATE SET value = EXCLUDED.value`,
        [key, value],
      );
    }
  });
}

/** Tira os parâmetros de anúncio do dono: volta ao padrão seguro (sem valor, a regra não roda e o gasto é negado). */
export function clearAdLimits(): Promise<void> {
  return withAdminDb(async (db) => {
    await db.query(`DELETE FROM limits WHERE key LIKE 'ads.%'`);
  });
}

/**
 * Pede uma passada de ingestão AGORA (o agendador só enfileira oito por dia). O job entra na fila `ads.ingest` do pg-boss e o worker do
 * `alfred-scheduler` o roda: lê a Meta falsa com o token de leitura, grava as métricas e acorda o E1 em sombra.
 */
export function enqueueAdsIngest(): Promise<void> {
  return withAdminDb(async (db) => {
    await db.query(
      `INSERT INTO pgboss.job (name, data, policy) VALUES ('ads.ingest', '{"trigger":"manual"}'::jsonb, 'short')`,
    );
  });
}

export interface AdEntityRow {
  level: string;
  externalId: string;
  status: string;
  productId: string | null;
  proposalId: string | null;
  dailyBudgetCents: number | null;
}

/** As entidades de anúncio que o Alfred espelha, da mais antiga à mais nova. */
export function adEntities(): Promise<AdEntityRow[]> {
  return withAdminDb(async (db) => {
    const { rows } = await db.query<{
      level: string;
      external_id: string;
      status: string;
      product_id: string | null;
      proposal_id: string | null;
      daily_budget_cents: string | null;
    }>(
      `SELECT level, external_id, status, product_id, proposal_id, daily_budget_cents::text
         FROM ad_entities ORDER BY created_at, id`,
    );
    return rows.map((r) => ({
      level: r.level,
      externalId: r.external_id,
      status: r.status,
      productId: r.product_id,
      proposalId: r.proposal_id,
      dailyBudgetCents: r.daily_budget_cents === null ? null : Number(r.daily_budget_cents),
    }));
  });
}

export interface ShadowRow {
  id: string;
  rule: string;
  action: string;
  answer: string | null;
  summary: string;
}

export function shadowProposals(): Promise<ShadowRow[]> {
  return withAdminDb(async (db) => {
    const { rows } = await db.query<ShadowRow>(
      `SELECT id, rule, action, answer, summary FROM ad_shadow_proposals ORDER BY fired_at, id`,
    );
    return rows;
  });
}

/** Quantas linhas de `metrics_daily` (última revisão) uma entidade tem e a soma do gasto, em centavos: a prova independente do que a tela mostra. */
export function metricsOfEntity(
  externalId: string,
): Promise<{ days: number; spendCents: number; purchases: number }> {
  return withAdminDb(async (db) => {
    const { rows } = await db.query<{ days: string; spend: string; purchases: string }>(
      `WITH latest AS (
         SELECT DISTINCT ON (m.day_start) m.spend_cents, m.purchases
           FROM metrics_daily m JOIN ad_entities e ON e.id = m.entity_id
          WHERE e.external_id = $1 ORDER BY m.day_start, m.revision DESC)
       SELECT count(*)::text AS days, COALESCE(sum(spend_cents), 0)::text AS spend, COALESCE(sum(purchases), 0)::text AS purchases FROM latest`,
      [externalId],
    );
    return {
      days: Number(rows[0]?.days ?? 0),
      spendCents: Number(rows[0]?.spend ?? 0),
      purchases: Number(rows[0]?.purchases ?? 0),
    };
  });
}

/** As contas de anúncios que o Alfred espelha (a primeira passada de ingestão as traz). */
export function adAccounts(): Promise<
  { externalId: string; currency: string; ingestible: boolean }[]
> {
  return withAdminDb(async (db) => {
    const { rows } = await db.query<{ external_id: string; currency: string; ingestible: boolean }>(
      `SELECT external_id, currency, ingestible FROM ad_accounts ORDER BY created_at, external_id`,
    );
    return rows.map((r) => ({
      externalId: r.external_id,
      currency: r.currency,
      ingestible: r.ingestible,
    }));
  });
}

export interface CredentialRow {
  reader: string;
  isWrite: boolean;
  version: number;
  keyId: string;
  last4: string;
  ephemeralPub: Buffer;
  nonce: Buffer;
  ciphertext: Buffer;
}

/** Todas as versões de um campo do cofre (o administrador do teste vê o texto cifrado; a API, nunca), da mais antiga à mais nova. */
export function credentialRows(service: string, field: string): Promise<CredentialRow[]> {
  return withAdminDb(async (db) => {
    const { rows } = await db.query<{
      reader: string;
      is_write: boolean;
      version: number;
      key_id: string;
      last4: string;
      ephemeral_pub: Buffer;
      nonce: Buffer;
      ciphertext: Buffer;
    }>(
      `SELECT reader, is_write, version, key_id, last4, ephemeral_pub, nonce, ciphertext
         FROM credential_versions WHERE service = $1 AND field = $2 ORDER BY version, reader`,
      [service, field],
    );
    return rows.map((r) => ({
      reader: r.reader,
      isWrite: r.is_write,
      version: r.version,
      keyId: r.key_id,
      last4: r.last4,
      ephemeralPub: r.ephemeral_pub,
      nonce: r.nonce,
      ciphertext: r.ciphertext,
    }));
  });
}

/** Quantas revogações o campo tem (linhas só-acréscimo). */
export function credentialRevocations(service: string, field: string): Promise<number> {
  return withAdminDb(async (db) => {
    const { rows } = await db.query<{ n: string }>(
      'SELECT count(*)::text AS n FROM credential_revocations WHERE service = $1 AND field = $2',
      [service, field],
    );
    return Number(rows[0]?.n ?? 0);
  });
}
