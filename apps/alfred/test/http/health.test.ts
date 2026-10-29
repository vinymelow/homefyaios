/**
 * `/healthz` e `/readyz`. O `/readyz` é o que o deploy espera ficar 200 por 60 segundos (IMPLEMENTATION.md §17.2);
 * por isso ele precisa ficar vermelho nos defeitos que um deploy ruim produz: banco fora, papel errado, esquema
 * que não bate com o código.
 */
import { createPool } from '@homefy/db';
import { createTestDatabase, type TestDatabase } from '@homefy/db/testing';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { createTestApp, type TestApp } from './app';

describe('/healthz', () => {
  let t: TestApp;
  beforeAll(async () => {
    t = await createTestApp();
  });
  afterAll(async () => {
    await t.close();
  });

  it('diz que o processo está vivo, sem depender de nada', async () => {
    const res = await t.app.inject({ method: 'GET', url: '/healthz' });
    expect(res.statusCode).toBe(200);
    expect(res.json()).toMatchObject({ status: 'ok' });
  });
});

describe('/readyz', () => {
  let db: TestDatabase;
  beforeAll(async () => {
    db = await createTestDatabase();
  });
  afterAll(async () => {
    await db.close();
  });

  it('banco migrado, papel certo e matriz em dia: 200 pronto', async () => {
    const t = await createTestApp({ db });
    try {
      const res = await t.app.inject({ method: 'GET', url: '/readyz' });

      expect(res.statusCode).toBe(200);
      expect(res.json()).toEqual({
        status: 'ready',
        checks: {
          database: { ok: true },
          role: { ok: true, role: 'api_rw' },
          schema: { ok: true },
          killswitch: { ok: true, level: 0 },
        },
        // ADR-053: o estado das integrações de cada processo (nenhum relatou ainda neste banco).
        integrations: {},
      });
    } finally {
      await t.close();
    }
  });

  it('conectado como outro papel (DATABASE_URL errada): 503 e diz qual papel', async () => {
    const t = await createTestApp({ db, env: { DATABASE_URL: db.url('agents_rw') } });
    try {
      const res = await t.app.inject({ method: 'GET', url: '/readyz' });

      expect(res.statusCode).toBe(503);
      expect(res.json()).toMatchObject({
        status: 'not_ready',
        checks: { role: { ok: false, detail: 'conectado como "agents_rw", esperado "api_rw"' } },
      });
    } finally {
      await t.close();
    }
  });

  it('privilégio que derivou da matriz (INV-021) derruba a prontidão', async () => {
    const t = await createTestApp({ db, extra: { grantsCacheMs: 0 } });
    try {
      await db.admin.query('GRANT TRUNCATE ON approvals TO api_rw');

      const res = await t.app.inject({ method: 'GET', url: '/readyz' });

      expect(res.statusCode).toBe(503);
      const body = res.json<{ checks: { schema: { ok: boolean; problems: string[] } } }>();
      expect(body.checks.schema.ok).toBe(false);
      expect(body.checks.schema.problems.join('\n')).toContain('api_rw TEM TRUNCATE em approvals');

      await db.admin.query('REVOKE TRUNCATE ON approvals FROM api_rw');
      expect((await t.app.inject({ method: 'GET', url: '/readyz' })).statusCode).toBe(200);
    } finally {
      await t.close();
    }
  });

  it('migração faltando (código à frente do banco): 503', async () => {
    const t = await createTestApp({ db, extra: { grantsCacheMs: 0 } });
    try {
      await db.admin.query('ALTER TABLE passkeys RENAME TO passkeys_old');
      try {
        const res = await t.app.inject({ method: 'GET', url: '/readyz' });
        expect(res.statusCode).toBe(503);
        expect(JSON.stringify(res.json())).toContain('passkeys');
      } finally {
        await db.admin.query('ALTER TABLE passkeys_old RENAME TO passkeys');
      }
    } finally {
      await t.close();
    }
  });

  it('banco fora do ar: 503, sem derrubar o processo', async () => {
    const t = await createTestApp({ db });
    try {
      const dead = createPool(db.url('api_rw'), { max: 1 });
      await dead.end();
      const { buildServer } = await import('../../src/http/server');
      const app = await buildServer({ config: t.config, pool: dead, logger: t.app.log });

      const res = await app.inject({ method: 'GET', url: '/readyz' });

      expect(res.statusCode).toBe(503);
      expect(res.json()).toMatchObject({
        status: 'not_ready',
        checks: { database: { ok: false } },
      });
      expect((await app.inject({ method: 'GET', url: '/healthz' })).statusCode).toBe(200); // vivo, mas não pronto
      await app.close();
    } finally {
      await t.close();
    }
  });
});
