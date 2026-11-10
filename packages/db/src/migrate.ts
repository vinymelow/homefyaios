/**
 * Runner de migrações SQL (ADR-027).
 *  - Arquivos `NNNN_nome.up.sql` e `NNNN_nome.down.sql`, sempre em par, numeração sem buracos.
 *  - Trava consultiva: duas instâncias subindo ao mesmo tempo aplicam cada migração uma só vez.
 *  - Checksum do `up`: editar uma migração já aplicada é erro (migração aplicada é imutável).
 *  - Cada migração roda numa transação junto com o seu registro em `schema_migrations`.
 * Produção só sobe (`migrate`); `rollback` serve a desenvolvimento e ao teste de ida e volta.
 */
import { createHash } from 'node:crypto';
import { existsSync, readdirSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import { ConflictError, InvariantError } from '@homefy/core';
import type { Pool, PoolClient } from 'pg';
import { installQueueSchema, type QueueSchemaOptions } from './queue-schema';
import { applyGrants } from './roles/apply';

export const MIGRATIONS_DIR = join(import.meta.dirname, '..', 'migrations');
const LOCK_KEY = 'homefy:migrations';
const FILE = /^(\d{4})_([a-z0-9_]+)\.(up|down)\.sql$/;

export interface Migration {
  /** `0001_foundation` */
  id: string;
  up: string;
  down: string;
  /** SHA-256 do `up`. */
  checksum: string;
}

/**
 * Onde estão as migrações quando ninguém diz: `MIGRATIONS_DIR`, ou a pasta `migrations/` ao lado do código empacotado (a imagem), ou a do pacote.
 */
export function defaultMigrationsDir(): string {
  const fromEnv = process.env.MIGRATIONS_DIR?.trim();
  if (fromEnv) return fromEnv;
  const bundled = join(import.meta.dirname, 'migrations');
  return existsSync(bundled) ? bundled : MIGRATIONS_DIR;
}

/**
 * O banco tem migração mais nova que a última que este código conhece? É o estado normal da VOLTA de uma atualização (G-201): a versão anterior
 * roda sobre o banco já migrado. Na dúvida (sem a pasta, sem a tabela) responde `false`, e tudo segue estrito como antes.
 */
export async function schemaAhead(
  db: { query: Pool['query'] },
  dir: string = defaultMigrationsDir(),
): Promise<boolean> {
  try {
    const newest = loadMigrations(dir).at(-1)?.id;
    if (newest === undefined) return false;
    const { rows } = await db.query<{ id: string }>(
      'SELECT id FROM schema_migrations ORDER BY id DESC LIMIT 1',
    );
    return rows[0] !== undefined && rows[0].id > newest;
  } catch {
    return false;
  }
}

export function loadMigrations(dir: string = MIGRATIONS_DIR): Migration[] {
  const parts = new Map<string, { up?: string; down?: string }>();
  for (const name of readdirSync(dir).sort()) {
    const m = FILE.exec(name);
    if (!m) continue;
    const id = `${m[1]}_${m[2]}`;
    const entry = parts.get(id) ?? {};
    entry[m[3] as 'up' | 'down'] = readFileSync(join(dir, name), 'utf8');
    parts.set(id, entry);
  }

  const ids = [...parts.keys()].sort();
  ids.forEach((id, i) => {
    const expected = String(i + 1).padStart(4, '0');
    if (!id.startsWith(`${expected}_`)) {
      throw new InvariantError(
        `numeração de migrações com buraco: esperado ${expected}, achei ${id}`,
      );
    }
  });

  return ids.map((id) => {
    const { up, down } = parts.get(id) ?? {};
    if (up === undefined || down === undefined) {
      throw new InvariantError(`a migração ${id} precisa dos dois arquivos: .up.sql e .down.sql`);
    }
    return { id, up, down, checksum: createHash('sha256').update(up).digest('hex') };
  });
}

async function withLock<T>(pool: Pool, fn: (client: PoolClient) => Promise<T>): Promise<T> {
  const client = await pool.connect();
  try {
    await client.query('SELECT pg_advisory_lock(hashtext($1))', [LOCK_KEY]);
    return await fn(client);
  } finally {
    await client
      .query('SELECT pg_advisory_unlock(hashtext($1))', [LOCK_KEY])
      .catch(() => undefined);
    client.release();
  }
}

async function appliedMigrations(client: PoolClient): Promise<Map<string, string>> {
  await client.query(`
    CREATE TABLE IF NOT EXISTS schema_migrations (
      id         text PRIMARY KEY,
      checksum   text NOT NULL,
      applied_at timestamptz NOT NULL DEFAULT now()
    )`);
  const { rows } = await client.query<{ id: string; checksum: string }>(
    'SELECT id, checksum FROM schema_migrations ORDER BY id',
  );
  return new Map(rows.map((r) => [r.id, r.checksum]));
}

async function inTransaction(
  client: PoolClient,
  id: string,
  sql: string,
  after: string,
  params: unknown[],
) {
  await client.query('BEGIN');
  try {
    await client.query(sql);
    await client.query(after, params);
    await client.query('COMMIT');
  } catch (cause) {
    await client.query('ROLLBACK');
    throw new InvariantError(
      `falha na migração ${id}: ${cause instanceof Error ? cause.message : String(cause)}`,
      {
        cause,
      },
    );
  }
}

/** Aplica as migrações pendentes, em ordem. Devolve os ids aplicados nesta chamada. */
export async function migrate(pool: Pool, options: { dir?: string } = {}): Promise<string[]> {
  const all = loadMigrations(options.dir);
  return withLock(pool, async (client) => {
    const applied = await appliedMigrations(client);

    for (const m of all) {
      const recorded = applied.get(m.id);
      if (recorded !== undefined && recorded !== m.checksum) {
        throw new ConflictError(
          'migration.checksum_mismatch',
          `a migração ${m.id} já foi aplicada e o arquivo mudou; crie uma migração nova em vez de editar`,
        );
      }
    }
    // Migração aplicada que este código não conhece. Se TODAS são mais novas que a última daqui, o banco está À FRENTE: é a volta de uma
    // atualização (a versão anterior sobe sobre o banco já migrado; G-201). Segue sem aplicar nada. Um id desconhecido NO MEIO da sequência
    // continua sendo erro: aí o histórico divergiu.
    const newest = all.at(-1)?.id ?? '';
    for (const id of applied.keys()) {
      if (!all.some((m) => m.id === id) && id <= newest) {
        throw new ConflictError(
          'migration.unknown_applied',
          `o banco tem a migração ${id}, que não existe nesta versão do código`,
        );
      }
    }

    const done: string[] = [];
    for (const m of all) {
      if (applied.has(m.id)) continue;
      await inTransaction(
        client,
        m.id,
        m.up,
        'INSERT INTO schema_migrations (id, checksum) VALUES ($1, $2)',
        [m.id, m.checksum],
      );
      done.push(m.id);
    }
    return done;
  });
}

/** Desfaz as últimas `steps` migrações aplicadas (padrão: 1). Só para desenvolvimento e testes. */
export async function rollback(
  pool: Pool,
  options: { dir?: string; steps?: number } = {},
): Promise<string[]> {
  const all = loadMigrations(options.dir);
  const steps = options.steps ?? 1;
  return withLock(pool, async (client) => {
    const applied = await appliedMigrations(client);
    const targets = all
      .filter((m) => applied.has(m.id))
      .reverse()
      .slice(0, steps);
    for (const m of targets) {
      await inTransaction(client, m.id, m.down, 'DELETE FROM schema_migrations WHERE id = $1', [
        m.id,
      ]);
    }
    return targets.map((m) => m.id);
  });
}

/**
 * É o que `alfred migrate` executa: sobe as migrações SQL, instala o esquema da fila com as filas conhecidas
 * e reaplica a matriz de privilégios (idempotente). Tudo como administrador.
 */
export async function migrateAll(
  pool: Pool,
  options: { dir?: string } & QueueSchemaOptions = {},
): Promise<string[]> {
  const done = await migrate(pool, options.dir === undefined ? {} : { dir: options.dir });
  await installQueueSchema(pool, options.queues === undefined ? {} : { queues: options.queues });
  await applyGrants(pool);
  return done;
}
