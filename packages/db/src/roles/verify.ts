/**
 * Conferência da matriz contra o banco real (INV-021). Serve a dois usos:
 *  - o teste de privilégios (o banco de teste tem que bater com a matriz);
 *  - o `/readyz` em produção: privilégio que derivou do declarado derruba a prontidão.
 * Devolve uma lista de divergências legíveis; lista vazia = banco igual à matriz.
 */
import type { Pool, PoolClient } from 'pg';
import {
  FUNCTION_GRANTS,
  parsePrivilege,
  ROLE_NAMES,
  SEQUENCE_GRANTS,
  TABLE_GRANTS,
} from './matrix';
import type { RoleName } from './matrix';

type Db = Pool | PoolClient;

const TABLE_KINDS = [
  'SELECT',
  'INSERT',
  'UPDATE',
  'DELETE',
  'TRUNCATE',
  'REFERENCES',
  'TRIGGER',
] as const;
const COLUMN_KINDS = ['SELECT', 'INSERT', 'UPDATE'] as const;

export interface VerifyGrantsOptions {
  /**
   * O banco está à frente deste código (a volta de uma atualização; `schemaAhead`, G-201): um objeto que a matriz não conhece é da versão mais nova
   * e deixa de ser divergência. Ele fica SEM privilégio nenhum (a matriz desta versão foi reaplicada e não o cita), e isso continua conferido.
   */
  schemaAhead?: boolean;
}

export async function verifyGrants(db: Db, options: VerifyGrantsOptions = {}): Promise<string[]> {
  const problems: string[] = [];
  const roles = [...ROLE_NAMES];

  // --- objetos sem decisão, ou decisão sobre objeto que não existe ------------------------------
  const tables = (
    await db.query<{ name: string }>(
      `SELECT tablename AS name FROM pg_tables WHERE schemaname = 'public'`,
    )
  ).rows.map((r) => r.name);
  const sequences = (
    await db.query<{ name: string }>(
      `SELECT sequencename AS name FROM pg_sequences WHERE schemaname = 'public'`,
    )
  ).rows.map((r) => r.name);
  const functions = (
    await db.query<{ name: string }>(
      `SELECT DISTINCT p.proname AS name FROM pg_proc p
        WHERE p.pronamespace = 'public'::regnamespace
          AND NOT EXISTS (SELECT 1 FROM pg_depend d WHERE d.objid = p.oid AND d.deptype = 'e')`,
    )
  ).rows.map((r) => r.name);

  const compare = (kind: string, actual: string[], declared: string[]) => {
    if (options.schemaAhead !== true)
      for (const name of actual)
        if (!declared.includes(name))
          problems.push(`${kind} "${name}" existe sem decisão na matriz`);
    for (const name of declared)
      if (!actual.includes(name)) problems.push(`a matriz cita ${kind} "${name}", que não existe`);
  };
  compare('tabela', tables, Object.keys(TABLE_GRANTS));
  compare('sequência', sequences, Object.keys(SEQUENCE_GRANTS));
  compare('função', functions, Object.keys(FUNCTION_GRANTS));

  // --- privilégios de tabela ---------------------------------------------------------------------
  const tableRows = (
    await db.query<{ tbl: string; role: string; kind: string; actual: boolean }>(
      `SELECT c.relname AS tbl, r.rolname AS role, k.kind, has_table_privilege(r.rolname, c.oid, k.kind) AS actual
         FROM pg_class c
         JOIN pg_namespace n ON n.oid = c.relnamespace AND n.nspname = 'public' AND c.relkind = 'r'
         CROSS JOIN unnest($1::text[]) AS r(rolname)
         CROSS JOIN unnest($2::text[]) AS k(kind)`,
      [roles, [...TABLE_KINDS]],
    )
  ).rows;
  for (const { tbl, role, kind, actual } of tableRows) {
    const declared = (TABLE_GRANTS[tbl]?.[role as RoleName] ?? []).map(parsePrivilege);
    const expected = declared.some((d) => d.kind === kind && d.columns.length === 0);
    if (actual !== expected) {
      problems.push(
        `${role} ${actual ? 'TEM' : 'NÃO TEM'} ${kind} em ${tbl}, mas a matriz ${expected ? 'concede' : 'não concede'}`,
      );
    }
  }

  // --- privilégios por coluna --------------------------------------------------------------------
  const columnRows = (
    await db.query<{ tbl: string; col: string; role: string; kind: string; actual: boolean }>(
      `SELECT c.relname AS tbl, a.attname AS col, r.rolname AS role, k.kind,
              has_column_privilege(r.rolname, c.oid, a.attnum, k.kind) AS actual
         FROM pg_class c
         JOIN pg_namespace n ON n.oid = c.relnamespace AND n.nspname = 'public' AND c.relkind = 'r'
         JOIN pg_attribute a ON a.attrelid = c.oid AND a.attnum > 0 AND NOT a.attisdropped
         CROSS JOIN unnest($1::text[]) AS r(rolname)
         CROSS JOIN unnest($2::text[]) AS k(kind)`,
      [roles, [...COLUMN_KINDS]],
    )
  ).rows;
  for (const { tbl, col, role, kind, actual } of columnRows) {
    const declared = (TABLE_GRANTS[tbl]?.[role as RoleName] ?? [])
      .map(parsePrivilege)
      .filter((d) => d.kind === kind);
    const expected = declared.some((d) => d.columns.length === 0 || d.columns.includes(col));
    if (actual !== expected) {
      problems.push(
        `${role} ${actual ? 'TEM' : 'NÃO TEM'} ${kind} na coluna ${tbl}.${col}, mas a matriz ${expected ? 'concede' : 'não concede'}`,
      );
    }
  }

  // --- sequências --------------------------------------------------------------------------------
  const sequenceRows = (
    await db.query<{ seq: string; role: string; actual: boolean }>(
      `SELECT s.sequencename AS seq, r.rolname AS role,
              has_sequence_privilege(r.rolname, format('public.%I', s.sequencename), 'USAGE') AS actual
         FROM pg_sequences s CROSS JOIN unnest($1::text[]) AS r(rolname) WHERE s.schemaname = 'public'`,
      [roles],
    )
  ).rows;
  for (const { seq, role, actual } of sequenceRows) {
    const expected = (SEQUENCE_GRANTS[seq]?.[role as RoleName] ?? []).includes('USAGE');
    if (actual !== expected)
      problems.push(
        `${role} ${actual ? 'TEM' : 'NÃO TEM'} USAGE em ${seq}, mas a matriz ${expected ? 'concede' : 'não concede'}`,
      );
  }

  // --- funções: EXECUTE por papel, e nenhum EXECUTE herdado do PUBLIC ---------------------------
  const functionRows = (
    await db.query<{ fn: string; role: string; actual: boolean }>(
      `SELECT p.proname AS fn, r.rolname AS role, has_function_privilege(r.rolname, p.oid, 'EXECUTE') AS actual
         FROM pg_proc p CROSS JOIN unnest($1::text[]) AS r(rolname)
        WHERE p.pronamespace = 'public'::regnamespace
          AND NOT EXISTS (SELECT 1 FROM pg_depend d WHERE d.objid = p.oid AND d.deptype = 'e')`,
      [roles],
    )
  ).rows;
  for (const { fn, role, actual } of functionRows) {
    const expected = (FUNCTION_GRANTS[fn] ?? []).includes(role as RoleName);
    if (actual !== expected)
      problems.push(
        `${role} ${actual ? 'TEM' : 'NÃO TEM'} EXECUTE em ${fn}(), mas a matriz ${expected ? 'concede' : 'não concede'}`,
      );
  }
  const publicExecute = (
    await db.query<{ fn: string }>(
      `SELECT p.proname AS fn FROM pg_proc p, aclexplode(coalesce(p.proacl, acldefault('f', p.proowner))) a
        WHERE p.pronamespace = 'public'::regnamespace AND a.grantee = 0 AND a.privilege_type = 'EXECUTE'
          AND NOT EXISTS (SELECT 1 FROM pg_depend d WHERE d.objid = p.oid AND d.deptype = 'e')`,
    )
  ).rows;
  for (const { fn } of publicExecute) problems.push(`PUBLIC tem EXECUTE em ${fn}()`);

  return problems;
}
