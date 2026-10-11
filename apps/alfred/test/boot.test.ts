/**
 * O ponto de entrada REAL (`main.api.ts`), como processo: recusa configuração inválida, sobe com a válida e
 * encerra limpo com SIGTERM. Cobre a ponta que `buildServer` sozinho não cobre (INV-013, INV-017: "o boot recusa").
 */
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { createServer } from 'node:net';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { installQueueSchema } from '@homefy/db';
import { createTestDatabase, type TestDatabase } from '@homefy/db/testing';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { allQueueSpecs } from '../src/queues';
import { startProcess, waitFor } from './helpers';

const ENTRY = fileURLToPath(new URL('../src/main.api.ts', import.meta.url));

const freePort = (): Promise<number> =>
  new Promise((resolve, reject) => {
    const server = createServer();
    server.once('error', reject);
    server.listen(0, '127.0.0.1', () => {
      const address = server.address();
      const port = typeof address === 'object' && address ? address.port : 0;
      server.close(() => resolve(port));
    });
  });

const run = (env: Record<string, string>) => startProcess(ENTRY, env);

describe('boot do alfred-api', () => {
  let db: TestDatabase;
  beforeAll(async () => {
    db = await createTestDatabase();
    // A API consome a fila `policy.evaluate` (M2, ADR-033): o migrador a cria, e o boot confere que ela existe.
    await installQueueSchema(db.admin, { queues: allQueueSpecs() });
  });
  afterAll(async () => {
    await db.close();
  });

  const production = (extra: Record<string, string> = {}): Record<string, string> => ({
    NODE_ENV: 'production',
    ALFRED_ENV: 'production',
    DATABASE_URL: 'postgres://api_rw:senha@127.0.0.1:1/homefy',
    ALFRED_PUBLIC_URL: 'https://alfred.homefyshop.online',
    JARVIS_ORIGIN: 'https://hq.example.ts.net',
    WEBAUTHN_RP_ID: 'hq.example.ts.net',
    SESSION_SECRET: 'x'.repeat(48),
    CONNECTORS_MODE: 'real',
    ...extra,
  });

  it('INV-017 · produção com ALLOW_TEST_INJECTION=1 não sobe e diz por quê', async () => {
    const r = run(production({ ALLOW_TEST_INJECTION: '1' }));
    expect(await r.exit).toBe(1);
    expect(r.stderr()).toContain(
      'ALLOW_TEST_INJECTION=1 é proibido em ALFRED_ENV=production (INV-017)',
    );
  });

  it('INV-013 · produção com conectores falsos não sobe', async () => {
    const r = run(production({ CONNECTORS_MODE: 'fake' }));
    expect(await r.exit).toBe(1);
    expect(r.stderr()).toContain('exige CONNECTORS_MODE=real');
  });

  it('configuração inválida lista os problemas e nunca repete a senha do banco', async () => {
    const r = run({ DATABASE_URL: 'mysql://usuario:SENHA-SECRETA@host/db', PORT: 'abc' });
    expect(await r.exit).toBe(1);
    expect(r.stderr()).toContain('DATABASE_URL deve ser uma URL postgres://');
    expect(r.stderr()).toContain('PORT deve ser um inteiro');
    expect(r.stderr() + r.stdout()).not.toContain('SENHA-SECRETA');
  });

  it('banco inacessível: não sobe', async () => {
    const r = run({
      DATABASE_URL: 'postgres://api_rw:senha@127.0.0.1:1/homefy',
      PORT: String(await freePort()),
    });
    expect(await r.exit).toBe(1);
    expect(r.stderr()).toContain('alfred-api não subiu');
    expect(r.stderr()).not.toContain('senha@');
  });

  it('conectado como outro papel: não sobe (privilégio mínimo)', async () => {
    const r = run({ DATABASE_URL: db.url('agents_rw'), PORT: String(await freePort()) });
    expect(await r.exit).toBe(1);
    expect(r.stderr()).toContain('precisa conectar como "api_rw"');
  });

  it('INV-011 · política inválida impede o boot, com o arquivo e o problema (o processo não sobe com regra pela metade)', async () => {
    const root = mkdtempSync(join(tmpdir(), 'homefy-resources-'));
    try {
      mkdirSync(join(root, 'knowledge', 'policies'), { recursive: true });
      mkdirSync(join(root, '.claude', 'agents'), { recursive: true });
      // Uma regra que cita um fato que não existe falha NO CARREGAMENTO, não em produção (§9.2).
      writeFileSync(
        join(root, 'knowledge', 'policies', 'POL-RUIM-001.yaml'),
        [
          'id: POL-RUIM-001',
          'version: 1.0.0',
          'action: shopify.publish_page',
          'min_level_for_auto: 3',
          'allow_if:',
          '  - { fact: fato.que.nao.existe, op: eq, value: true }',
          'approval: { expires_in: 2d, max_defers: 2, push: jarvis }',
        ].join('\n'),
      );
      const r = run({
        DATABASE_URL: db.url('api_rw'),
        PORT: String(await freePort()),
        RESOURCES_DIR: root,
      });
      expect(await r.exit).toBe(1);
      expect(r.stderr()).toContain('alfred-api não subiu');
      expect(r.stderr()).toContain('política inválida');
      expect(r.stderr()).toContain('fato.que.nao.existe');
    } finally {
      rmSync(root, { recursive: true, force: true });
    }
  });

  it('a fila das propostas ausente: não sobe (melhor recusar do que perder proposta)', async () => {
    const empty = await createTestDatabase(); // migrado, mas sem o esquema da fila
    try {
      const r = run({ DATABASE_URL: empty.url('api_rw'), PORT: String(await freePort()) });
      expect(await r.exit).toBe(1);
      expect(r.stderr()).toContain('alfred-api não subiu');
    } finally {
      await empty.close();
    }
  });

  it('configuração válida: sobe, responde /readyz e encerra limpo com SIGTERM', async () => {
    const port = await freePort();
    const r = run({ DATABASE_URL: db.url('api_rw'), PORT: String(port), LOG_LEVEL: 'info' });

    const ready = await waitFor(
      'o processo responder /readyz',
      async () => {
        try {
          const res = await fetch(`http://127.0.0.1:${port}/readyz`);
          return res.status === 200 ? ((await res.json()) as { status: string }) : false;
        } catch {
          return false;
        }
      },
      { timeoutMs: 30_000, everyMs: 200 },
    );
    expect(ready.status).toBe('ready');

    r.child.kill('SIGTERM');
    expect(await r.exit).toBe(0);
    expect(r.stdout()).toContain('alfred-api no ar');
    expect(r.stdout()).toContain('politica'); // o log de partida diz os parâmetros do motor de políticas
    expect(r.stdout()).not.toContain('senha'); // nenhuma senha de banco no log de partida
    expect(r.stdout()).not.toContain(new URL(db.url('api_rw')).password);
  });
});
