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
