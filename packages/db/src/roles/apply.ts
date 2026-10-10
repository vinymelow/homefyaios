import {
  ROLE_NAMES,
  FUNCTION_GRANTS,
  PGBOSS_ROLES,
  SEQUENCE_GRANTS,
  TABLE_GRANTS,
  parsePrivilege,
} from './matrix';
import type { RoleName } from './matrix';
import type { Pool, PoolClient } from 'pg';

type Db = Pool | PoolClient;

const ident = (name: string): string => `"${name.replace(/"/g, '""')}"`;
const roles = ROLE_NAMES.map(ident).join(', ');

/**
 * Reaplica a matriz de privilégios: primeiro revoga tudo, depois concede só o declarado.
 * Idempotente. Um objeto citado na matriz que não existe é erro (a matriz deve refletir a realidade).
 */
export async function applyGrants(db: Db): Promise<void> {
  await db.query(`REVOKE ALL ON ALL TABLES IN SCHEMA public FROM PUBLIC, ${roles}`);
  await db.query(`REVOKE ALL ON ALL SEQUENCES IN SCHEMA public FROM PUBLIC, ${roles}`);
  await db.query(`REVOKE ALL ON ALL FUNCTIONS IN SCHEMA public FROM PUBLIC, ${roles}`);

  for (const [table, byRole] of Object.entries(TABLE_GRANTS)) {
    for (const [role, privileges] of Object.entries(byRole)) {
      for (const privilege of privileges) {
        const { kind, columns } = parsePrivilege(privilege);
        const cols = columns.length > 0 ? ` (${columns.map(ident).join(', ')})` : '';
        await db.query(`GRANT ${kind}${cols} ON TABLE public.${ident(table)} TO ${ident(role)}`);
      }
    }
  }

  for (const [sequence, byRole] of Object.entries(SEQUENCE_GRANTS)) {
    for (const [role, privileges] of Object.entries(byRole)) {
      await db.query(
        `GRANT ${privileges.join(', ')} ON SEQUENCE public.${ident(sequence)} TO ${ident(role)}`,
      );
    }
  }

  for (const [fn, allowed] of Object.entries(FUNCTION_GRANTS)) {
    if (allowed.length === 0) continue;
    const { rows } = await db.query<{ signature: string }>(
      `SELECT p.oid::regprocedure::text AS signature
         FROM pg_proc p
        WHERE p.proname = $1 AND p.pronamespace = 'public'::regnamespace`,
      [fn],
    );
    if (rows.length === 0) throw new Error(`a matriz cita a função "${fn}", que não existe`);
    for (const { signature } of rows) {
      await db.query(`GRANT EXECUTE ON FUNCTION ${signature} TO ${allowed.map(ident).join(', ')}`);
    }
  }

  await applyPgBossGrants(db);
}

/** O pg-boss cria o próprio esquema; se já existir, os papéis de fila recebem acesso a ele. */
export async function applyPgBossGrants(db: Db): Promise<void> {
  const { rowCount } = await db.query(`SELECT 1 FROM pg_namespace WHERE nspname = 'pgboss'`);
  if (!rowCount) return;
  const to = PGBOSS_ROLES.map(ident).join(', ');
  await db.query(`GRANT USAGE ON SCHEMA pgboss TO ${to}`);
  await db.query(`GRANT SELECT, INSERT, UPDATE, DELETE ON ALL TABLES IN SCHEMA pgboss TO ${to}`);
  await db.query(`GRANT USAGE, SELECT ON ALL SEQUENCES IN SCHEMA pgboss TO ${to}`);
  await db.query(`GRANT EXECUTE ON ALL FUNCTIONS IN SCHEMA pgboss TO ${to}`);
  // Filas criadas depois (cada uma é uma partição nova) já nascem com o acesso certo.
  await db.query(
    `ALTER DEFAULT PRIVILEGES IN SCHEMA pgboss GRANT SELECT, INSERT, UPDATE, DELETE ON TABLES TO ${to}`,
  );
  await db.query(
    `ALTER DEFAULT PRIVILEGES IN SCHEMA pgboss GRANT USAGE, SELECT ON SEQUENCES TO ${to}`,
  );
}

/**
 * Habilita login e define a senha de cada papel. As senhas vêm do cofre de segredos, nunca do repositório.
 * Papéis são do cluster; executar de novo apenas troca a senha.
 */
export async function provisionRoles(db: Db, passwords: Record<RoleName, string>): Promise<void> {
  for (const role of ROLE_NAMES) {
    const password = passwords[role];
    if (password.length < 12)
      throw new Error(`senha do papel ${role} curta demais (mínimo 12 caracteres)`);
    const { rows } = await db.query<{ stmt: string }>(
      `SELECT format('ALTER ROLE %I LOGIN PASSWORD %L', $1::text, $2::text) AS stmt`,
      [role, password],
    );
    await db.query(rows[0]?.stmt ?? '');
  }
}
