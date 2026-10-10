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
