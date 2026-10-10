/**
 * O ponto de entrada REAL (`main.api.ts`), como processo: recusa configuração inválida, sobe com a válida e
 * encerra limpo com SIGTERM. Cobre a ponta que `buildServer` sozinho não cobre (INV-013, INV-017: "o boot recusa").
 */
import { spawn, type ChildProcess } from 'node:child_process';
import { createServer } from 'node:net';
import { fileURLToPath } from 'node:url';
import { createTestDatabase, type TestDatabase } from '@homefy/db/testing';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { waitFor } from './helpers';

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

interface Run {
  child: ChildProcess;
  stdout: () => string;
  stderr: () => string;
  exit: Promise<number | null>;
}

function run(env: Record<string, string>): Run {
  let out = '';
  let err = '';
  const child = spawn(process.execPath, ['--import', 'tsx', ENTRY], {
    // Ambiente mínimo e explícito: nada herdado do processo de teste.
    env: { PATH: process.env.PATH ?? '', HOME: process.env.HOME ?? '', ...env },
    stdio: ['ignore', 'pipe', 'pipe'],
  });
  child.stdout?.on('data', (c: Buffer) => (out += c.toString()));
  child.stderr?.on('data', (c: Buffer) => (err += c.toString()));
  const exit = new Promise<number | null>((resolve) => child.once('exit', (code) => resolve(code)));
  return { child, stdout: () => out, stderr: () => err, exit };
}

describe('boot do alfred-api', () => {
  let db: TestDatabase;
  beforeAll(async () => {
    db = await createTestDatabase();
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
    expect(r.stdout()).not.toContain('senha'); // nenhuma senha de banco no log de partida
    expect(r.stdout()).not.toContain(new URL(db.url('api_rw')).password);
  });
});
