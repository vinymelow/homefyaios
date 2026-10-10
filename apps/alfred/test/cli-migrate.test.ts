/**
 * `alfred migrate` (§17.2), como processo, contra um Postgres 17 DEDICADO: é o que o primeiro deploy faz num servidor
 * vazio. Dedicado porque a senha de um papel vale para o CLUSTER inteiro: trocá-la no servidor do harness derrubaria
 * os outros arquivos de teste, que dividem esse servidor.
 *
 *   INV-001  o contêiner de migração também não recebe credencial de escrita;
 *   INV-008  nenhuma senha (do administrador ou dos papéis) aparece na saída, nem em caso de erro;
 *   INV-021  ao terminar, o banco está exatamente como a matriz de privilégios manda.
 */
import { cpSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import {
  createPool,
  loadMigrations,
  MIGRATIONS_DIR,
  ROLE_NAMES,
  verifyGrants,
  type RoleName,
} from '@homefy/db';
import { IMAGE } from '@homefy/db/testing/constants';
import { PostgreSqlContainer, type StartedPostgreSqlContainer } from '@testcontainers/postgresql';
import pg from 'pg';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { rolePasswordVariable } from '../src/config';
import { runCli, type CliRun } from './helpers';

const CLI = fileURLToPath(new URL('../src/cli.ts', import.meta.url));

let container: StartedPostgreSqlContainer;
let server: pg.Pool;
beforeAll(async () => {
  container = await new PostgreSqlContainer(IMAGE)
    .withUsername('postgres')
    .withPassword('admin-secret-password')
    .withDatabase('postgres')
    .start();
  server = new pg.Pool({ connectionString: container.getConnectionUri(), max: 2 });
}, 180_000);
afterAll(async () => {
  await server?.end();
  await container?.stop();
});

let counter = 0;
/** Um banco vazio no servidor dedicado (os papéis, que são do cluster, nascem na migração 0001). */
async function blankDatabase(): Promise<{ name: string; adminUrl: string }> {
  counter += 1;
  const name = `m_${Date.now().toString(36)}_${counter}`;
  await server.query(`CREATE DATABASE ${name}`);
  const url = new URL(container.getConnectionUri());
  url.pathname = `/${name}`;
  return { name, adminUrl: url.toString() };
}

const passwordsFor = (tag: string): Record<RoleName, string> =>
  Object.fromEntries(ROLE_NAMES.map((role) => [role, `${role}-${tag}-senha-forte`])) as Record<
    RoleName,
    string
  >;

const envFor = (
  adminUrl: string,
  passwords: Record<RoleName, string>,
  extra: Record<string, string> = {},
): Record<string, string> => ({
  NODE_ENV: 'production',
  ALFRED_ENV: 'staging',
  MIGRATE_DATABASE_URL: adminUrl,
  ...Object.fromEntries(ROLE_NAMES.map((role) => [rolePasswordVariable(role), passwords[role]])),
  ...extra,
});

const migrate = (env: Record<string, string>): Promise<CliRun> => runCli(CLI, ['migrate'], env);

/** Conecta como o papel, com a senha dada; devolve quem o banco diz que somos. */
async function loginAs(adminUrl: string, role: RoleName, password: string): Promise<string> {
  const url = new URL(adminUrl);
  url.username = role;
  url.password = password;
  const pool = createPool(url.toString(), { max: 1 });
  try {
    const { rows } = await pool.query<{ who: string }>('SELECT session_user::text AS who');
    return rows[0]?.who ?? '';
  } finally {
    await pool.end();
  }
}

describe('alfred migrate', () => {
  it('num banco vazio: sobe as migrações e as filas, deixa os papéis com as senhas do cofre e os privilégios na matriz', async () => {
    const { adminUrl } = await blankDatabase();
    const passwords = passwordsFor('a');

    const run = await migrate(envFor(adminUrl, passwords));

    expect(run.code).toBe(0);
    expect(run.out).toContain('Migrações aplicadas: 0001_foundation');
    expect(run.out).toContain('Papéis prontos: api_rw, agents_rw, executor_rw, scheduler_rw.');
    for (const role of ROLE_NAMES)
      expect(await loginAs(adminUrl, role, passwords[role])).toBe(role);

    const admin = createPool(adminUrl, { max: 1 });
    try {
      expect(await verifyGrants(admin)).toEqual([]);
      const { rows } = await admin.query<{ n: number }>(
        "SELECT count(*)::int AS n FROM pg_namespace WHERE nspname = 'pgboss'",
      );
      expect(rows[0]?.n).toBe(1); // o esquema das filas veio junto (ADR-031)
    } finally {
      await admin.end();
    }
  });

  it('é idempotente: a segunda vez não tem nada pendente, e uma senha nova substitui a antiga', async () => {
    const { adminUrl } = await blankDatabase();
    const first = passwordsFor('a');
    const second = { ...first, api_rw: 'api_rw-rotacionada-senha-forte' };
    expect((await migrate(envFor(adminUrl, first))).code).toBe(0);

    const again = await migrate(envFor(adminUrl, second));

    expect(again.code).toBe(0);
    expect(again.out).toContain('Nenhuma migração pendente.');
    expect(await loginAs(adminUrl, 'api_rw', second.api_rw)).toBe('api_rw');
    await expect(loginAs(adminUrl, 'api_rw', first.api_rw)).rejects.toThrow(/password/i);
  });

  it('configuração incompleta: lista TODOS os problemas, sem repetir valor nenhum, e não toca o banco', async () => {
    const { adminUrl } = await blankDatabase();
    const run = await migrate({
      NODE_ENV: 'production',
      ALFRED_ENV: 'staging',
      MIGRATE_DATABASE_URL: adminUrl,
      [rolePasswordVariable('api_rw')]: 'curta',
      [rolePasswordVariable('agents_rw')]: 'agents_rw-senha-forte-demais',
    });

    expect(run.code).toBe(1);
    expect(run.err).toContain('DB_PASSWORD_API_RW deve ter ao menos 12 caracteres');
    expect(run.err).toContain('DB_PASSWORD_EXECUTOR_RW é obrigatória');
    expect(run.err).toContain('DB_PASSWORD_SCHEDULER_RW é obrigatória');
    expect(run.err).not.toContain('DB_PASSWORD_AGENTS_RW'); // essa estava boa
    expect(run.err + run.out).not.toContain('curta');
    expect(run.err + run.out).not.toContain('agents_rw-senha-forte-demais');
    expect(run.err + run.out).not.toContain(new URL(adminUrl).password);

    const admin = createPool(adminUrl, { max: 1 });
    try {
      const { rows } = await admin.query("SELECT to_regclass('schema_migrations') AS t");
      expect(rows[0]?.t).toBeNull(); // nada foi aplicado
    } finally {
      await admin.end();
    }
  });

  it('sem a conexão do administrador: diz qual variável falta', async () => {
    const run = await migrate({ NODE_ENV: 'production', ALFRED_ENV: 'staging' });
    expect(run.code).toBe(1);
    expect(run.err).toContain('MIGRATE_DATABASE_URL é obrigatória');
  });

  it('INV-001 · credencial de escrita no ambiente da migração é recusada', async () => {
    const { adminUrl } = await blankDatabase();
    const run = await migrate(
      envFor(adminUrl, passwordsFor('a'), { SHOPIFY_TOKEN_WRITE: 'shpat_nao_deve_estar_aqui' }),
    );
    expect(run.code).toBe(1);
    expect(run.err).toContain('credencial de escrita no ambiente do alfred-migrate (INV-001)');
    expect(run.err + run.out).not.toContain('shpat_nao_deve_estar_aqui');
  });

  it('migração quebrada: falha com o motivo, desfaz só ela, e nenhuma senha vaza na mensagem', async () => {
    const { adminUrl } = await blankDatabase();
    const dir = mkdtempSync(join(tmpdir(), 'homefy-migrate-'));
    try {
      cpSync(MIGRATIONS_DIR, dir, { recursive: true });
      // a quebrada precisa ser a próxima de verdade (numeração sem buraco)
      const next = String(loadMigrations().length + 1).padStart(4, '0');
      writeFileSync(
        join(dir, `${next}_quebrada.up.sql`),
        'SELECT coluna_que_nao_existe FROM events;\n',
      );
      writeFileSync(join(dir, `${next}_quebrada.down.sql`), 'SELECT 1;\n');

      const passwords = passwordsFor('a');
      const run = await migrate(envFor(adminUrl, passwords, { MIGRATIONS_DIR: dir }));

      expect(run.code).toBe(1);
      expect(run.err).toContain(`falha na migração ${next}_quebrada`);
      for (const secret of [...Object.values(passwords), new URL(adminUrl).password]) {
        expect(run.err + run.out).not.toContain(secret);
      }
      const admin = createPool(adminUrl, { max: 1 });
      try {
        const { rows } = await admin.query<{ id: string }>('SELECT id FROM schema_migrations');
        expect(rows.map((r) => r.id)).not.toContain(`${next}_quebrada`);
        expect(rows.length).toBeGreaterThan(0); // as boas ficaram aplicadas
      } finally {
        await admin.end();
      }
    } finally {
      rmSync(dir, { recursive: true, force: true });
    }
  });

  it('sem comando, o CLI explica os dois comandos; comando desconhecido sai com 2', async () => {
    const none = await runCli(CLI, [], {});
    expect(none.code).toBe(0);
    expect(none.err).toContain('migrate');
    expect(none.err).toContain('bootstrap');
    const unknown = await runCli(CLI, ['apagar-tudo'], {});
    expect(unknown.code).toBe(2);
  });
});
