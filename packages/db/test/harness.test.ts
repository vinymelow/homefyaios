import { EVENT_TYPES } from '@homefy/contracts';
import { afterAll, describe, expect, it } from 'vitest';
import { createTestDatabase, type TestDatabase } from '../src/testing/harness';

// INV-012 — o banco dos testes é o Postgres real da produção (ADR-004), nunca mock nem banco em memória.
describe('INV-012 — harness de teste com Postgres real', () => {
  const created: TestDatabase[] = [];
  const open = async (options?: { migrated?: boolean }) => {
    const db = await createTestDatabase(options);
    created.push(db);
    return db;
  };

  afterAll(async () => {
    await Promise.all(created.map((db) => db.close()));
  });

  it('é um PostgreSQL 17 com pgvector disponível (a imagem pgvector/pgvector:pg17)', async () => {
    const db = await open();
    const { rows: version } = await db.admin.query<{ v: string }>('SELECT version() AS v');
    expect(version[0]?.v).toMatch(/^PostgreSQL 17\./);

    const { rows: ext } = await db.admin.query<{ name: string }>(
      `SELECT name FROM pg_available_extensions WHERE name = 'vector'`,
    );
    expect(ext).toHaveLength(1);
  });

  it('entrega o banco já migrado, com o catálogo de eventos e o kill switch em 0', async () => {
    const db = await open();
    const { rows } = await db.admin.query<{ n: number }>(
      'SELECT count(*)::int AS n FROM event_types',
    );
    expect(rows[0]?.n).toBe(EVENT_TYPES.length); // o catálogo do código é o do banco (INV-005)
    const ks = await db.admin.query<{ level: number }>('SELECT level FROM killswitch WHERE id = 1');
    expect(ks.rows[0]?.level).toBe(0);
  });

  it('conecta COMO cada papel de aplicação, não como administrador', async () => {
    const db = await open();
    for (const role of ['api_rw', 'agents_rw', 'executor_rw', 'scheduler_rw'] as const) {
      const { rows } = await db
        .pool(role)
        .query<{ who: string; super: string }>(
          `SELECT current_user AS who, current_setting('is_superuser') AS super`,
        );
      expect(rows[0]).toEqual({ who: role, super: 'off' });
    }
  });

  it('isola um banco do outro', async () => {
    const [a, b] = [await open(), await open()];
    expect(a.name).not.toBe(b.name);
    await a.admin.query(`CREATE TABLE only_in_a (id int)`);
    const { rows } = await b.admin.query(`SELECT to_regclass('only_in_a') AS t`);
    expect(rows[0]?.t).toBeNull();
  });

  it('cria um banco vazio quando pedido (para testar o próprio runner de migrações)', async () => {
    const db = await open({ migrated: false });
    const { rows } = await db.admin.query<{ n: number }>(
      `SELECT count(*)::int AS n FROM pg_tables WHERE schemaname = 'public'`,
    );
    expect(rows[0]?.n).toBe(0);
  });

  it('close() derruba o banco', async () => {
    const db = await createTestDatabase();
    const name = db.name;
    const probe = await open();
    await db.close();
    const { rows } = await probe.admin.query(`SELECT 1 FROM pg_database WHERE datname = $1`, [
      name,
    ]);
    expect(rows).toHaveLength(0);
  });
});
