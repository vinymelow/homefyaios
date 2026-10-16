/** Os tetos que o dono define na tabela `limits` (IMPLEMENTATION.md §5.4; `LIMIT_DEFINITIONS` em `@homefy/contracts`). */
import type { LimitKey } from '@homefy/contracts';
import type { Queryable } from '@homefy/db';

/** O teto atual de uma chave, ou `null` se o dono nunca o definiu (INV-011: sem teto, a ação que gasta não acontece). */
export async function readLimit(db: Queryable, key: LimitKey): Promise<number | null> {
  const { rows } = await db.query<{ value: string }>(
    'SELECT value::text AS value FROM limits WHERE key = $1',
    [key],
  );
  const row = rows[0];
  return row === undefined ? null : Number(row.value);
}
