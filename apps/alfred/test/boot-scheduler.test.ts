/**
 * O ponto de entrada REAL do `alfred-scheduler` (`main.scheduler.ts`), como processo: sobe com o papel `scheduler_rw`,
 * despacha de verdade os eventos do Ledger (INV-022, ponta a ponta) e encerra limpo. Recusa o papel errado e
 * credencial de escrita (INV-001).
 */
import { spawn, type ChildProcess } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import { createTestDatabase, type TestDatabase } from '@homefy/db/testing';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { emitSample, waitFor } from './helpers';

const ENTRY = fileURLToPath(new URL('../src/main.scheduler.ts', import.meta.url));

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
    env: { PATH: process.env.PATH ?? '', HOME: process.env.HOME ?? '', ...env },
    stdio: ['ignore', 'pipe', 'pipe'],
  });
  child.stdout?.on('data', (c: Buffer) => (out += c.toString()));
  child.stderr?.on('data', (c: Buffer) => (err += c.toString()));
  const exit = new Promise<number | null>((resolve) => child.once('exit', (code) => resolve(code)));
  return { child, stdout: () => out, stderr: () => err, exit };
}

describe('boot do alfred-scheduler', () => {
  let db: TestDatabase;
  beforeAll(async () => {
    db = await createTestDatabase();
  });
  afterAll(async () => {
    await db.close();
  });

  it('sobe como scheduler_rw, despacha o Ledger de verdade e encerra limpo com SIGTERM', async () => {
    const r = run({ DATABASE_URL: db.url('scheduler_rw'), NODE_ENV: 'test', LOG_LEVEL: 'info' });
    await waitFor('o scheduler subir', async () => r.stdout().includes('alfred-scheduler no ar'), {
      timeoutMs: 30_000,
      everyMs: 100,
    });

    // Um evento real, emitido pela API: o scheduler (outro processo, outro papel) o marca como despachado.
    const created = await emitSample(db.pool('api_rw'), 'shopify.product.updated', 1);
    await waitFor('o evento ser despachado', async () => {
      const { rowCount } = await db.admin.query(
        'SELECT 1 FROM event_dispatch WHERE event_seq = $1',
        [created.seq],
      );
      return rowCount === 1;
    });

    r.child.kill('SIGTERM');
    expect(await r.exit).toBe(0);
    expect(r.stdout()).not.toContain('erro interno da fila'); // a supervisão não reclamou de privilégio
    expect(r.stdout()).not.toContain(new URL(db.url('scheduler_rw')).password);
  });

  it('recupera na partida o que ficou pendente com o processo fora', async () => {
    const created = await emitSample(db.pool('api_rw'), 'shopify.order.paid', 2);
    const r = run({ DATABASE_URL: db.url('scheduler_rw'), NODE_ENV: 'test', LOG_LEVEL: 'info' });

    await waitFor('o pendente ser despachado', async () => {
      const { rowCount } = await db.admin.query(
        'SELECT 1 FROM event_dispatch WHERE event_seq = $1',
        [created.seq],
      );
      return rowCount === 1;
    });

    r.child.kill('SIGTERM');
    expect(await r.exit).toBe(0);
  });

  it('conectado como outro papel: não sobe (privilégio mínimo)', async () => {
    const r = run({ DATABASE_URL: db.url('api_rw'), NODE_ENV: 'test' });
    expect(await r.exit).toBe(1);
    expect(r.stderr()).toContain('precisa conectar como "scheduler_rw"');
  });

  it('INV-001 · variável de escrita no ambiente: não sobe, e não repete o valor', async () => {
    const r = run({
      DATABASE_URL: db.url('scheduler_rw'),
      NODE_ENV: 'test',
      META_MCP_TOKEN_WRITE: 'valor-secreto-xyz',
    });
    expect(await r.exit).toBe(1);
    expect(r.stderr()).toContain(
      'credencial de escrita no ambiente do alfred-scheduler (INV-001): META_MCP_TOKEN_WRITE',
    );
    expect(r.stderr()).not.toContain('valor-secreto-xyz');
  });

  it('produção sem o sinal de vida externo não sobe (§17.4)', async () => {
    const r = run({
      NODE_ENV: 'production',
      ALFRED_ENV: 'production',
      DATABASE_URL: db.url('scheduler_rw'),
    });
    expect(await r.exit).toBe(1);
    expect(r.stderr()).toContain('HEALTHCHECKS_PING_URL é obrigatória');
  });
});
