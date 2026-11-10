import { createHash } from 'node:crypto';
import { cpSync, mkdtempSync, readdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { ConflictError, InvariantError } from '@homefy/core';
import type pg from 'pg';
import { afterAll, afterEach, describe, expect, it } from 'vitest';
import { createPool } from '../src/client';
import {
  loadMigrations,
  migrate,
  migrateAll,
  MIGRATIONS_DIR,
  rollback,
  schemaAhead,
} from '../src/migrate';
import { verifyGrants } from '../src/roles/verify';
import { createTestDatabase, type TestDatabase } from '../src/testing/harness';

/** As migrações de verdade. Os testes derivam contagens e nomes daqui: uma migração nova não quebra nenhum deles. */
const ALL = loadMigrations();
const COUNT = ALL.length;
const LAST = ALL[COUNT - 1] as (typeof ALL)[number];
const nextNumber = String(COUNT + 1).padStart(4, '0');

const open: TestDatabase[] = [];
const blank = async (): Promise<TestDatabase> => {
  const db = await createTestDatabase({ migrated: false });
  open.push(db);
  return db;
};
const temps: string[] = [];
const copyOfMigrations = (): string => {
  const dir = mkdtempSync(join(tmpdir(), 'homefy-migrations-'));
  temps.push(dir);
  cpSync(MIGRATIONS_DIR, dir, { recursive: true });
  return dir;
};

afterAll(async () => {
  await Promise.all(open.map((d) => d.close()));
});
afterEach(() => {
  for (const d of temps.splice(0)) rmSync(d, { recursive: true, force: true });
});

/** Impressão digital do esquema: o que existe, com tipos. Serve para provar que desfazer limpa tudo. */
async function fingerprint(pool: pg.Pool): Promise<string[]> {
  const { rows } = await pool.query<{ item: string }>(`
    SELECT 'table '    || tablename AS item FROM pg_tables WHERE schemaname = 'public'
    UNION ALL SELECT 'column '   || table_name || '.' || column_name || ':' || data_type || ':' || is_nullable
                FROM information_schema.columns WHERE table_schema = 'public'
    UNION ALL SELECT 'function ' || p.oid::regprocedure::text FROM pg_proc p WHERE p.pronamespace = 'public'::regnamespace
    UNION ALL SELECT 'trigger '  || tgname || '@' || tgrelid::regclass::text FROM pg_trigger WHERE NOT tgisinternal
    UNION ALL SELECT 'index '    || indexname FROM pg_indexes WHERE schemaname = 'public'
    UNION ALL SELECT 'sequence ' || sequencename FROM pg_sequences WHERE schemaname = 'public'
    UNION ALL SELECT 'enum '     || t.typname FROM pg_type t JOIN pg_namespace n ON n.oid = t.typnamespace
                WHERE n.nspname = 'public' AND t.typtype = 'e'
    ORDER BY 1`);
  return rows.map((r) => r.item);
}

describe('runner de migrações (ADR-027): carregamento', () => {
  it('lê as migrações em ordem, sempre em par up/down, com checksum do up', () => {
    const all = loadMigrations();
    // As cinco primeiras são a base e não mudam de nome nem de ordem; as seguintes só se acrescentam ao fim.
    expect(all.slice(0, 5).map((m) => m.id)).toEqual([
      '0001_foundation',
      '0002_ledger',
      '0003_event_types',
      '0004_governance',
      '0005_identity',
    ]);
    for (const m of all) {
      expect(m.up.length).toBeGreaterThan(0);
      expect(m.down.length).toBeGreaterThan(0);
      expect(m.checksum).toBe(createHash('sha256').update(m.up).digest('hex'));
    }
  });

  it('recusa numeração com buraco', () => {
    const dir = copyOfMigrations();
    rmSync(join(dir, '0002_ledger.up.sql'));
    rmSync(join(dir, '0002_ledger.down.sql'));
    expect(() => loadMigrations(dir)).toThrow(InvariantError);
    expect(() => loadMigrations(dir)).toThrow(/buraco/);
  });

  it('recusa migração sem o par down', () => {
    const dir = copyOfMigrations();
    rmSync(join(dir, '0003_event_types.down.sql'));
    expect(() => loadMigrations(dir)).toThrow(/precisa dos dois arquivos/);
  });

  it('ignora arquivos que não são migrações', () => {
    const dir = copyOfMigrations();
    writeFileSync(join(dir, 'README.md'), 'notas');
    expect(loadMigrations(dir)).toHaveLength(COUNT);
  });
});

describe('runner de migrações: aplicação', () => {
  it('aplica tudo num banco vazio e, na segunda vez, não faz nada (idempotente)', async () => {
    const db = await blank();
    expect(await migrate(db.admin)).toHaveLength(COUNT);
    expect(await migrate(db.admin)).toEqual([]);
    const { rows } = await db.admin.query<{ id: string }>(
      'SELECT id FROM schema_migrations ORDER BY id',
    );
    expect(rows.map((r) => r.id)).toEqual(loadMigrations().map((m) => m.id));
  });

  it('migrateAll também aplica a matriz de privilégios', async () => {
    const db = await blank();
    await migrateAll(db.admin);
    expect(await verifyGrants(db.admin)).toEqual([]);
  });

  it('editar uma migração já aplicada é erro (checksum): crie uma nova', async () => {
    const db = await blank();
    const dir = copyOfMigrations();
    await migrate(db.admin, { dir });
    const file = join(dir, '0002_ledger.up.sql');
    writeFileSync(file, `${readFileSync(file, 'utf8')}\n-- alteração escondida\n`);
    await expect(migrate(db.admin, { dir })).rejects.toBeInstanceOf(ConflictError);
    await expect(migrate(db.admin, { dir })).rejects.toThrow(/já foi aplicada e o arquivo mudou/);
  });

  it('banco com migração desconhecida NO MEIO da sequência é erro (o histórico divergiu)', async () => {
    const db = await blank();
    await migrate(db.admin);
    await db.admin.query(
      `INSERT INTO schema_migrations (id, checksum) VALUES ('0001_fantasma', 'x')`,
    );
    await expect(migrate(db.admin)).rejects.toThrow(/não existe nesta versão do código/);
  });

  // A volta de uma atualização (G-201): a versão ANTERIOR sobe sobre o banco já migrado pela nova. Antes isto era erro, e a volta automática
  // do atualizador nunca funcionava quando a versão nova trazia migração.
  it('banco À FRENTE (só migrações mais novas que a última daqui) não é erro: nada é aplicado e a matriz desta versão vale', async () => {
    const db = await blank();
    await migrateAll(db.admin);
    const older = copyOfMigrations();
    rmSync(join(older, `${LAST.id}.up.sql`));
    rmSync(join(older, `${LAST.id}.down.sql`));
    expect(await schemaAhead(db.admin)).toBe(false);
    expect(await schemaAhead(db.admin, older)).toBe(true);
    expect(await migrate(db.admin, { dir: older })).toEqual([]);
    // Um objeto que a matriz desta versão não conhece: divergência em modo estrito, tolerado quando o banco está à frente,
    // e SEM privilégio para nenhum papel de aplicação.
    await db.admin.query('CREATE TABLE da_versao_nova (id int)');
    expect(await verifyGrants(db.admin)).toContain(
      'tabela "da_versao_nova" existe sem decisão na matriz',
    );
    expect(await verifyGrants(db.admin, { schemaAhead: true })).toEqual([]);
    await db.admin.query('GRANT SELECT ON da_versao_nova TO api_rw');
    expect(await verifyGrants(db.admin, { schemaAhead: true })).not.toEqual([]);
  });

  it('uma migração que falha desfaz tudo dela e não é registrada; as anteriores permanecem', async () => {
    const db = await blank();
    const dir = copyOfMigrations();
    writeFileSync(
      join(dir, `${nextNumber}_quebrada.up.sql`),
      'CREATE TABLE sera_desfeita (id int);\nSELECT coluna_que_nao_existe FROM events;\n',
    );
    writeFileSync(join(dir, `${nextNumber}_quebrada.down.sql`), 'DROP TABLE sera_desfeita;\n');
    await expect(migrate(db.admin, { dir })).rejects.toThrow(
      new RegExp(`falha na migração ${nextNumber}_quebrada`),
    );

    const { rows: applied } = await db.admin.query('SELECT id FROM schema_migrations');
    expect(applied).toHaveLength(COUNT);
    const { rows: leftover } = await db.admin.query(`SELECT to_regclass('sera_desfeita') AS t`);
    expect(leftover[0]?.t).toBeNull();
  });

  it('duas instâncias subindo ao mesmo tempo aplicam cada migração uma única vez', async () => {
    const db = await blank();
    const [a, b] = [
      createPool(db.url('admin'), { max: 2 }),
      createPool(db.url('admin'), { max: 2 }),
    ];
    try {
      const [first, second] = await Promise.all([migrate(a), migrate(b)]);
      expect(first.length + second.length).toBe(COUNT);
      const { rows } = await db.admin.query<{ n: number }>(
        'SELECT count(*)::int AS n FROM schema_migrations',
      );
      expect(rows[0]?.n).toBe(COUNT);
    } finally {
      await Promise.all([a.end(), b.end()]);
    }
  });
});

describe('migrações reversíveis (definição de pronto, IMPLEMENTATION.md §15.5)', () => {
  it('subir, descer tudo e subir de novo devolve exatamente o mesmo esquema', async () => {
    const db = await blank();
    await migrate(db.admin);
    const first = await fingerprint(db.admin);
    expect(first.length).toBeGreaterThan(50);

    const undone = await rollback(db.admin, { steps: 99 });
    expect(undone).toEqual(
      loadMigrations()
        .map((m) => m.id)
        .reverse(),
    );
    // depois de desfazer tudo sobra só a tabela de controle
    expect(await fingerprint(db.admin)).toEqual([
      'column schema_migrations.applied_at:timestamp with time zone:NO',
      'column schema_migrations.checksum:text:NO',
      'column schema_migrations.id:text:NO',
      expect.stringMatching(/^index schema_migrations_pkey$/),
      'table schema_migrations',
    ]);

    await migrate(db.admin);
    expect(await fingerprint(db.admin)).toEqual(first);
  });

  it('rollback de 1 passo desfaz só a última migração', async () => {
    const db = await blank();
    await migrate(db.admin);
    expect(await rollback(db.admin)).toEqual([LAST.id]);
    const nextTwo = ALL.slice(COUNT - 3, COUNT - 1)
      .map((m) => m.id)
      .reverse();
    expect(await rollback(db.admin, { steps: 2 })).toEqual(nextTwo);
    const { rows } = await db.admin.query('SELECT id FROM schema_migrations ORDER BY id');
    expect(rows.map((r) => r.id)).toEqual(ALL.slice(0, COUNT - 3).map((m) => m.id));
  });

  it('cada migração, sozinha, sobe e desce limpa (up N, down N, up N)', async () => {
    for (const steps of ALL.map((_, i) => i + 1)) {
      const db = await blank();
      const dir = copyOfMigrations();
      // mantém só as primeiras `steps` migrações
      for (const f of readdirSync(dir)) {
        const n = Number(f.slice(0, 4));
        if (Number.isInteger(n) && n > steps) rmSync(join(dir, f));
      }
      await migrate(db.admin, { dir });
      const up = await fingerprint(db.admin);
      await rollback(db.admin, { dir });
      await migrate(db.admin, { dir });
      expect(await fingerprint(db.admin), `até a migração ${steps}`).toEqual(up);
    }
  });
});
