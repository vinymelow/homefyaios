/** Acesso administrativo ao banco de teste, só para o que o produto não faz de propósito (ex.: envelhecer uma sessão). */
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
      payload: Record<string, unknown>;
    }>(
      `SELECT seq::text, type, subject_type, subject_id, payload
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

/** As propostas das execuções do produto, da mais antiga para a mais nova. */
export function proposalsOf(productId: string): Promise<ProposalRow[]> {
  return withAdminDb(async (db) => {
    const { rows } = await db.query<{ id: string; status: string; action_type: string }>(
      `SELECT p.id, p.status, p.action_type
         FROM proposals p JOIN workflow_runs r ON r.id = p.run_id
        WHERE r.subject_type = 'product' AND r.subject_id = $1 ORDER BY p.created_at, p.id`,
      [productId],
    );
    return rows.map((r) => ({ id: r.id, status: r.status, actionType: r.action_type }));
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
