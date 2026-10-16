/**
 * O ponto de entrada REAL do serviço `fake-r2` (`main.fake-r2.ts`), como processo (ADR-041, ponto 11; INV-013, INV-001, INV-006): sobe,
 * guarda e devolve um objeto pelos MESMOS adaptadores do executor e da API, não tem `DELETE`, e encerra limpo; e RECUSA subir com
 * conectores reais, fora de `ALFRED_ENV=local` ou com qualquer chave do R2 no ambiente.
 */
import { createServer } from 'node:net';
import { fileURLToPath } from 'node:url';
import { describe, expect, it } from 'vitest';
import { mediaKey, sha256Hex } from '../src/connectors/storage/key';
import { createApiMedia } from '../src/connectors/storage/reader-access';
import { createExecutorMedia } from '../src/connectors/storage/writer-access';
import { noopLogger } from '../src/lib/logger';
import { startProcess, waitFor } from './helpers';

const ENTRY = fileURLToPath(new URL('../src/main.fake-r2.ts', import.meta.url));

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

describe('boot do fake-r2', () => {
  it('sobe, guarda e devolve um objeto pelos adaptadores de verdade, recusa DELETE e encerra limpo com SIGTERM', async () => {
    const port = await freePort();
    const r = startProcess(ENTRY, {
      NODE_ENV: 'development',
      PORT: String(port),
      LOG_LEVEL: 'info',
    });
    await waitFor('o R2 falso subir', async () => r.stdout().includes('fake-r2 no ar'), {
      timeoutMs: 30_000,
      everyMs: 100,
    });

    const endpoint = `http://127.0.0.1:${port}`;
    expect((await fetch(`${endpoint}/healthz`)).status).toBe(200);

    const bytes = Uint8Array.from({ length: 300 }, (_, i) => i % 200);
    const key = mediaKey({ productId: 'p1', creativeId: 'c1', sha256: sha256Hex(bytes) });
    await createExecutorMedia({ mode: 'fake', endpoint }, { logger: noopLogger }).put(
      key,
      bytes,
      'video/mp4',
    );
    const read = await createApiMedia({ mode: 'fake', endpoint }).get(key, { start: 10, end: 19 });
    expect(Array.from(read!.bytes)).toEqual(Array.from(bytes.subarray(10, 20)));
    expect(
      (await fetch(`${endpoint}/homefy-videos-fake/${key}`, { method: 'DELETE' })).status,
    ).toBe(405);

    r.child.kill('SIGTERM');
    expect(await r.exit).toBe(0);
    expect(r.stdout()).toContain('SÓ desenvolvimento e teste');
  });

  it.each([
    [{ CONNECTORS_MODE: 'real' }, 'só roda com CONNECTORS_MODE=fake'],
    [{ ALFRED_ENV: 'staging', NODE_ENV: 'production' }, 'só roda com ALFRED_ENV=local'],
    [{ R2_ACCESS_KEY_WRITE: 'valor-secreto-xyz' }, 'credencial de escrita no ambiente do fake-r2'],
    [{ R2_SECRET_KEY_READ: 'valor-secreto-xyz' }, 'R2_SECRET_KEY_READ no ambiente do fake-r2'],
  ])('%o: não sobe', async (env, message) => {
    const r = startProcess(ENTRY, { NODE_ENV: 'development', ...env });
    expect(await r.exit).toBe(1);
    expect(r.stderr()).toContain(message);
    expect(r.stderr()).not.toContain('valor-secreto-xyz');
  });
});
