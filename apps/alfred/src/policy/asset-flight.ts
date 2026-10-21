/**
 * As reservas de ativos em voo (M5b; ADR-046, G-163): o dinheiro que um ativo `requested` (com a proposta liberada) ou `generating` já reservou e que
 * ainda NÃO está no livro (`cost_ledger`). Os fatos de gasto de imagem E de vídeo as somam, porque o teto diário e o do produto são um só (G-163).
 */
import type { Queryable } from '@homefy/db';

const toNumber = (text: string | null | undefined): number => Number(text ?? '0');

/**
 * As reservas de ativos em voo: o que ainda NÃO está no livro. `turn` é a "vez" da proposta (o instante em que foi liberada); `null` = a
 * primeira avaliação, que vê todas as reservas. Devolve o total e o do produto, em micro-dólares.
 */
export async function assetFlight(
  db: Queryable,
  args: {
    excludeAssetId: string | null;
    productId: string;
    turnAt: Date | null;
    proposalId: string;
  },
): Promise<{ allMicros: number; productMicros: number }> {
  const { rows } = await db.query<{ all_micros: string; product_micros: string }>(
    `SELECT COALESCE(sum(a.estimate_usd_micros), 0)::text AS all_micros,
            COALESCE(sum(a.estimate_usd_micros) FILTER (WHERE a.product_id = $2), 0)::text AS product_micros
       FROM page_assets a
       LEFT JOIN proposals p ON p.id = a.proposal_id
      CROSS JOIN LATERAL (
              SELECT COALESCE(
                       (SELECT decided_at FROM approvals WHERE proposal_id = a.proposal_id AND decision = 'approve'),
                       (SELECT evaluated_at FROM policy_decisions WHERE proposal_id = a.proposal_id AND moment = 'request')
                     ) AS at
            ) reserved
      WHERE ($1::uuid IS NULL OR a.id <> $1::uuid)
        AND NOT EXISTS (SELECT 1 FROM cost_ledger l WHERE l.ref_type = 'page_asset' AND l.ref_id = a.id::text)
        AND (
          a.status = 'generating'
          OR (a.status = 'requested' AND p.status IN ('allowed', 'approved', 'executing')
              AND ($3::timestamptz IS NULL OR (reserved.at, a.proposal_id) < ($3::timestamptz, $4::uuid)))
        )`,
    [args.excludeAssetId, args.productId, args.turnAt, args.proposalId],
  );
  return {
    allMicros: toNumber(rows[0]?.all_micros),
    productMicros: toNumber(rows[0]?.product_micros),
  };
}

/** A "vez" desta proposta: a aprovação do dono, ou a decisão ALLOW do pedido; `null` se ainda não foi liberada. */
export async function turnOf(db: Queryable, proposalId: string): Promise<Date | null> {
  const { rows } = await db.query<{ at: Date | null }>(
    `SELECT COALESCE(
              (SELECT decided_at FROM approvals WHERE proposal_id = $1 AND decision = 'approve'),
              (SELECT evaluated_at FROM policy_decisions WHERE proposal_id = $1 AND moment = 'request' AND decision = 'ALLOW')
            ) AS at`,
    [proposalId],
  );
  return rows[0]?.at ?? null;
}
