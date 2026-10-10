/**
 * Harness de teste: um banco isolado e descartável por arquivo de teste, no Postgres 17 real (ADR-026).
 * Uso:
 *   const db = await createTestDatabase();       // clone do banco-modelo, já migrado e com a matriz aplicada
 *   const api = db.pool('api_rw');               // conecta COMO o papel, com as permissões reais
 *   await db.close();                            // derruba conexões e o banco
 */
import { randomBytes } from 'node:crypto';
import pg from 'pg';
import { inject } from 'vitest';
import { createPool, installTypeParsers, type Pool } from '../client';
import type { RoleName } from '../roles/matrix';
import { testRolePassword } from './constants';
import './provided-context';

export interface TestDatabase {
  name: string;
  /** Pool com privilégio de administração (migrador). Use só para preparar e inspecionar. */
  admin: Pool;
  url(role: RoleName | 'admin'): string;
  /** Pool conectado COMO o papel de aplicação. Fechado automaticamente em `close()`. */
  pool(role: RoleName): Pool;
  close(): Promise<void>;
}

export interface TestDatabaseOptions {
  /** `false` cria um banco vazio, sem migrações (para testar o próprio runner). Padrão: `true`. */
  migrated?: boolean;
}

export async function createTestDatabase(options: TestDatabaseOptions = {}): Promise<TestDatabase> {
  installTypeParsers();
  const adminUrl = inject('pgAdminUrl');
  const templateDb = inject('pgTemplateDb');
  const name = `t_${randomBytes(6).toString('hex')}`;

  const server = new pg.Pool({ connectionString: adminUrl, max: 1 });
  try {
    // Os privilégios (ACL das tabelas) acompanham o clone: o modelo já foi migrado e teve a matriz aplicada.
    const create =
      options.migrated === false
        ? `CREATE DATABASE ${name}`
        : `CREATE DATABASE ${name} TEMPLATE ${templateDb}`;
    await server.query(create);
  } finally {
    await server.end();
  }

  const urlFor = (role: RoleName | 'admin'): string => {
    const u = new URL(adminUrl);
    u.pathname = `/${name}`;
    if (role !== 'admin') {
      u.username = role;
      u.password = testRolePassword(role);
    }
    return u.toString();
  };

  const admin = createPool(urlFor('admin'), { max: 4 });
  const pools = new Map<RoleName, Pool>();

  return {
    name,
    admin,
    url: urlFor,
    pool(role) {
      let p = pools.get(role);
      if (!p) {
        p = createPool(urlFor(role), { max: 4, applicationName: `test-${role}` });
        pools.set(role, p);
      }
      return p;
    },
    async close() {
      await Promise.all([...pools.values()].map((p) => p.end()));
      await admin.end();
      const cleanup = new pg.Pool({ connectionString: adminUrl, max: 1 });
      try {
        await cleanup.query(`DROP DATABASE IF EXISTS ${name} WITH (FORCE)`);
      } finally {
        await cleanup.end();
      }
    },
  };
}
