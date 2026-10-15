/**
 * A página como a LOJA a tinha num snapshot (M3; IMPLEMENTATION.md §13.2, aba "Página"; RECONCILIATION G-71): o Jarvis a mostra ao
 * lado da página nova, com a data da foto (o espelho é de até um dia atrás), e, depois de uma publicação, a foto `pre_write` exata.
 * O HTML que veio da loja é dado externo (INV-004): sai sempre passado de novo pelo sanitizador.
 */
import type { ProductStorePage } from '@homefy/contracts';
import type { Queryable } from '@homefy/db';
import { sanitizeHtml } from '@homefy/html';

interface SnapshotRow {
  id: string;
  reason: 'pre_write' | 'nightly' | 'initial';
  taken_at: Date;
  payload: { descriptionHtml?: unknown; seo?: { title?: unknown; description?: unknown } };
}

const text = (value: unknown): string | null =>
  typeof value === 'string' && value.trim() !== '' ? value : null;

export async function getStorePage(
  db: Queryable,
  productId: string,
  snapshotId: string | null,
): Promise<ProductStorePage> {
  const { rows } = await db.query<SnapshotRow>(
    `SELECT id, reason, taken_at, payload FROM shopify_snapshots
      WHERE product_id = $1 AND ($2::uuid IS NULL OR id = $2::uuid)
      ORDER BY taken_at DESC, id DESC LIMIT 1`,
    [productId, snapshotId],
  );
  const row = rows[0];
  if (!row) return { page: null };
  const html = typeof row.payload.descriptionHtml === 'string' ? row.payload.descriptionHtml : '';
  return {
    page: {
      snapshotId: row.id,
      reason: row.reason,
      takenAt: row.taken_at.toISOString(),
      html: sanitizeHtml(html).html,
      seoTitle: text(row.payload.seo?.title),
      seoDescription: text(row.payload.seo?.description),
    },
  };
}
