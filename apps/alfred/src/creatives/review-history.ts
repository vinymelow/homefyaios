/**
 * O que a amostragem precisa saber do passado da categoria (M5; ADR-041 ponto 9; RECONCILIATION G-109): quantos vídeos já passaram nas
 * checagens e no Auditor e como o dono julgou os últimos. Só LÊ; quem decide é `review.ts`, que é pura. O motor de criativos trava a
 * categoria (`lockCategory`) enquanto lê e grava, então dois vídeos auditados ao mesmo tempo não contam o mesmo "vigésimo".
 */
import type { Queryable } from '@homefy/db';
import type { ReviewHistory } from './review';

/** A categoria do produto (a do A1, em `products.category`); sem ela, `uncategorized`. */
const CATEGORY_SQL = `COALESCE(NULLIF(btrim(p.category), ''), 'uncategorized')`;

export async function categoryOf(db: Queryable, productId: string): Promise<string> {
  const { rows } = await db.query<{ category: string }>(
    `SELECT ${CATEGORY_SQL} AS category FROM products p WHERE p.id = $1`,
    [productId],
  );
  return rows[0]?.category ?? 'uncategorized';
}

/** Serializa as decisões de revisão de uma categoria até o fim da transação. */
export async function lockCategory(db: Queryable, category: string): Promise<void> {
  await db.query('SELECT pg_advisory_xact_lock(hashtextextended($1, 0))', [
    `creatives:review:${category}`,
  ]);
}

export async function readReviewHistory(
  db: Queryable,
  args: { creativeId: string; category: string; window: number },
): Promise<ReviewHistory> {
  const passed = await db.query<{ n: number }>(
    `SELECT count(*)::int AS n
       FROM creatives c JOIN products p ON p.id = c.product_id
      WHERE ${CATEGORY_SQL} = $1 AND c.audit_verdict = 'PASS' AND c.id <> $2`,
    [args.category, args.creativeId],
  );
  // O recurso (`appeal`) não é um julgamento do vídeo: só contam a aprovação e a rejeição do dono.
  const recent = await db.query<{ rejected: boolean }>(
    `SELECT (r.decision = 'reject') AS rejected
       FROM creative_reviews r
       JOIN creatives c ON c.id = r.creative_id
       JOIN products p ON p.id = c.product_id
      WHERE ${CATEGORY_SQL} = $1 AND r.decision IN ('approve', 'reject')
      ORDER BY r.decided_at DESC, r.id DESC
      LIMIT $2`,
    [args.category, args.window],
  );
  return {
    passedBefore: passed.rows[0]?.n ?? 0,
    recentRejections: recent.rows.map((r) => r.rejected),
  };
}
