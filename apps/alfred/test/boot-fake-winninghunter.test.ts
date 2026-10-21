/**
 * O ponto de entrada REAL do serviço `fake-winninghunter` (`main.fake-winninghunter.ts`), como processo (ADR-044 §4; INV-013, INV-008):
 * sobe, busca e gasta crédito pelo MESMO cliente que o `alfred-agents` usa, deixa o teste trocar o catálogo e conferir as buscas, e
 * encerra limpo; e RECUSA subir com conectores reais, fora de `ALFRED_ENV=local` ou com uma chave de verdade no ambiente.
 */
import { createServer } from 'node:net';
import { fileURLToPath } from 'node:url';
import { describe, expect, it } from 'vitest';
import { createWinningHunterReaderFor } from '../src/connectors/winninghunter';
import { startProcess, waitFor } from './helpers';

const ENTRY = fileURLToPath(new URL('../src/main.fake-winninghunter.ts', import.meta.url));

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

describe('boot do fake-winninghunter', () => {
  it('sobe, busca pelo cliente de verdade, troca o catálogo, mostra as buscas e encerra limpo com SIGTERM', async () => {
    const port = await freePort();
    const r = startProcess(ENTRY, {
      NODE_ENV: 'development',
      PORT: String(port),
      LOG_LEVEL: 'info',
    });
    await waitFor(
      'o WinningHunter falso subir',
      async () => r.stdout().includes('fake-winninghunter no ar'),
      { timeoutMs: 30_000, everyMs: 100 },
    );

    const origin = `http://127.0.0.1:${port}`;
    expect((await fetch(`${origin}/healthz`)).status).toBe(200);

    const reader = createWinningHunterReaderFor({ mode: 'fake', fakeUrl: origin });
    expect(reader).not.toBeNull();
    const post = (path: string, body: unknown): Promise<Response> =>
      fetch(`${origin}${path}`, {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify(body),
      });

    expect(
      (
        await post('/__fake/rows', {
          rows: [{ kind: 'product', terms: 'rack', id: 'e2e-1', title: 'Fridge Rack' }],
        })
      ).status,
    ).toBe(200);
    const found = await reader!.search({ kind: 'product', terms: 'rack', market: 'US', limit: 5 });
    expect(found.map((x) => x.title)).toEqual(['Fridge Rack']);

    const state = (await (await fetch(`${origin}/__fake/state`)).json()) as {
      credits: number;
      queries: { kind: string; terms: string; limit: number }[];
    };
    expect(state.credits).toBe(999);
    expect(state.queries).toEqual([{ kind: 'product', terms: 'rack', limit: 5 }]);

    expect((await post('/__fake/credits', { credits: 0 })).status).toBe(200);
    await expect(
      reader!.search({ kind: 'product', terms: 'rack', market: 'US', limit: 5 }),
    ).rejects.toMatchObject({ reason: 'credits_exhausted' });

    r.child.kill('SIGTERM');
    expect(await r.exit).toBe(0);
    expect(r.stdout()).toContain('SÓ desenvolvimento e teste');
  });

  it.each([
    [{ CONNECTORS_MODE: 'real' }, 'só roda com CONNECTORS_MODE=fake'],
    [{ ALFRED_ENV: 'staging', NODE_ENV: 'production' }, 'só roda com ALFRED_ENV=local'],
    [
      { WINNINGHUNTER_API_KEY: 'valor-secreto-xyz' },
      'WINNINGHUNTER_API_KEY no ambiente do fake-winninghunter',
    ],
  ])('%o: não sobe', async (env, message) => {
    const r = startProcess(ENTRY, { NODE_ENV: 'development', ...env });
    expect(await r.exit).toBe(1);
    expect(r.stderr()).toContain(message);
    expect(r.stderr()).not.toContain('valor-secreto-xyz');
  });
});
