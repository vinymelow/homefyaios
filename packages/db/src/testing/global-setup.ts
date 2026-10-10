/**
 * Setup global dos testes de banco (ADR-026, INV-012): Postgres 17 REAL, nunca mock.
 *  - `TEST_DATABASE_URL` definida: usa esse servidor (CI com serviço, ou Postgres local);
 *  - senão: sobe `pgvector/pgvector:pg17` com Testcontainers (a imagem de produção, ADR-004).
 * Cria uma vez um banco-modelo já migrado; cada arquivo de teste clona o modelo em milissegundos.
 */
import { PostgreSqlContainer } from '@testcontainers/postgresql';
import pg from 'pg';
import type { TestProject } from 'vitest/node';
import { migrateAll } from '../migrate';
import { provisionRoles } from '../roles/apply';
import { ROLE_NAMES, type RoleName } from '../roles/matrix';
import { IMAGE, testRolePassword } from './constants';

declare module 'vitest' {
  export interface ProvidedContext {
    pgAdminUrl: string;
    pgTemplateDb: string;
  }
}

export default async function setup(project: TestProject): Promise<() => Promise<void>> {
  let adminUrl = process.env.TEST_DATABASE_URL;
  let stop: () => Promise<void> = async () => undefined;

  if (!adminUrl) {
    const container = await new PostgreSqlContainer(IMAGE)
      .withUsername('postgres')
      .withPassword('postgres')
      .withDatabase('postgres')
      .withCommand([
        'postgres',
        '-c',
        'fsync=off',
        '-c',
        'synchronous_commit=off',
        '-c',
        'full_page_writes=off',
        '-c',
        'max_connections=300',
      ])
      .start();
    adminUrl = container.getConnectionUri();
    stop = async () => {
      await container.stop();
    };
  }

  const admin = new pg.Pool({ connectionString: adminUrl, max: 2 });
  const templateDb = `homefy_template_${Date.now().toString(36)}`;
  try {
    await admin.query(`CREATE DATABASE ${templateDb}`);
    const url = new URL(adminUrl);
    url.pathname = `/${templateDb}`;
    const templatePool = new pg.Pool({ connectionString: url.toString(), max: 1 });
    try {
      await migrateAll(templatePool); // a migração 0001 cria os papéis (objetos do cluster)
    } finally {
      await templatePool.end();
    }
    // Mesma ordem da produção: migrar, depois habilitar login e definir a senha dos papéis.
    await provisionRoles(
      admin,
      Object.fromEntries(ROLE_NAMES.map((r) => [r, testRolePassword(r)])) as Record<
        RoleName,
        string
      >,
    );
  } finally {
    await admin.end();
  }

  project.provide('pgAdminUrl', adminUrl);
  project.provide('pgTemplateDb', templateDb);

  return async () => {
    const cleanup = new pg.Pool({ connectionString: adminUrl, max: 1 });
    try {
      await cleanup.query(`DROP DATABASE IF EXISTS ${templateDb} WITH (FORCE)`);
    } finally {
      await cleanup.end();
    }
    await stop();
  };
}
