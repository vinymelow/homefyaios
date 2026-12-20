/**
 * O teto diário de DMs (M15; ADR-073 ponto 4; `daily_dm_cap` de `knowledge/ops/social.yaml`): conta o que saiu ou está saindo desde a
 * meia-noite no fuso do dono. A mesma conta serve à tela (`GET /api/social/posts`) e à guarda do X6, para as duas nunca discordarem.
 */
import type { Queryable } from '@homefy/db';

export async function dmsToday(db: Queryable, ownerTimeZone: string): Promise<number> {
  const { rows } = await db.query<{ n: string }>(
    `SELECT count(*)::text AS n FROM social_messages
      WHERE status IN ('sending', 'sent')
        AND created_at >= (date_trunc('day', now() AT TIME ZONE $1) AT TIME ZONE $1)`,
    [ownerTimeZone],
  );
  return Number(rows[0]?.n ?? 0);
}
