import { getTableConfig } from 'drizzle-orm/pg-core';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { allTables } from '../src/schema';
import { createTestDatabase, type TestDatabase } from '../src/testing/harness';

let db: TestDatabase;
beforeAll(async () => {
  db = await createTestDatabase();
});
afterAll(async () => {
  await db.close();
});

/** Tipo SQL do Drizzle → `data_type` do information_schema. */
const TYPE_MAP: Record<string, string> = {
  uuid: 'uuid',
  text: 'text',
  smallint: 'smallint',
  integer: 'integer',
  bigint: 'bigint',
  bigserial: 'bigint',
  'timestamp with time zone': 'timestamp with time zone',
  jsonb: 'jsonb',
  boolean: 'boolean',
  bytea: 'bytea',
  'text[]': 'ARRAY',
  'uuid[]': 'ARRAY',
  numeric: 'numeric',
  'numeric(5, 2)': 'numeric',
  proposal_status: 'USER-DEFINED',
  product_stage: 'USER-DEFINED',
  fact_class: 'USER-DEFINED',
};

interface DbColumn {
  column_name: string;
  data_type: string;
  is_nullable: 'YES' | 'NO';
}

// ADR-027: a fonte da verdade é o SQL das migrações; o Drizzle é só a tipagem de acesso em TypeScript.
// Este teste impede que os dois se separem em silêncio.
describe('deriva entre o esquema Drizzle e o banco real', () => {
  const tables = Object.values(allTables).map((t) => getTableConfig(t));

  it.each(tables.map((t) => [t.name, t] as const))(
    '%s: colunas, tipos e nulidade batem',
    async (name, config) => {
      const { rows } = await db.admin.query<DbColumn>(
        `SELECT column_name, data_type, is_nullable FROM information_schema.columns
        WHERE table_schema = 'public' AND table_name = $1`,
        [name],
      );
      const real = new Map(rows.map((r) => [r.column_name, r]));
      const declared = new Map(config.columns.map((c) => [c.name, c]));

      expect([...declared.keys()].sort(), `colunas de ${name}`).toEqual([...real.keys()].sort());

      for (const [column, def] of declared) {
        const actual = real.get(column) as DbColumn;
        const sqlType = def.getSQLType();
        expect(
          TYPE_MAP[sqlType],
          `tipo SQL "${sqlType}" de ${name}.${column} sem mapeamento no teste`,
        ).toBeDefined();
        expect(actual.data_type, `${name}.${column}`).toBe(TYPE_MAP[sqlType]);
        expect(actual.is_nullable === 'NO', `${name}.${column} NOT NULL`).toBe(def.notNull);
      }
    },
  );

  it('toda tabela do banco tem uma definição Drizzle (exceto o controle de migrações)', async () => {
    const { rows } = await db.admin.query<{ tablename: string }>(
      `SELECT tablename FROM pg_tables WHERE schemaname = 'public' ORDER BY tablename COLLATE "C"`,
    );
    const real = rows.map((r) => r.tablename).filter((t) => t !== 'schema_migrations');
    expect(tables.map((t) => t.name).sort()).toEqual(real);
  });
});
