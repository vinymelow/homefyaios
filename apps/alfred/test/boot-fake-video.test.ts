/**
 * O ponto de entrada REAL do serviço `fake-video` (`main.fake-video.ts`), como processo (ADR-041, ponto 11; INV-013, INV-001): sobe,
 * atende a rede interna com o comportamento do ambiente, e encerra limpo; e RECUSA subir com conectores reais, fora de
 * `ALFRED_ENV=local` ou com uma credencial de escrita no ambiente (o provedor falso jamais pode ficar no lugar do de verdade).
 */
import { createServer } from 'node:net';
import { fileURLToPath } from 'node:url';
import { describe, expect, it } from 'vitest';
import { startProcess, waitFor } from './helpers';

const ENTRY = fileURLToPath(new URL('../src/main.fake-video.ts', import.meta.url));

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

describe('boot do fake-video', () => {
  it('sobe com o comportamento do ambiente, responde /healthz e /__fake/config, e encerra limpo com SIGTERM', async () => {
    const port = await freePort();
    const r = startProcess(ENTRY, {
      NODE_ENV: 'development',
      PORT: String(port),
      LOG_LEVEL: 'info',
      FAKE_VIDEO_POLLS: '2',
      FAKE_VIDEO_DEFECT_EVERY: '4',
      FAKE_VIDEO_DEFECT_KINDS: 'landscape,no_audio',
    });
    await waitFor('o provedor falso subir', async () => r.stdout().includes('fake-video no ar'), {
      timeoutMs: 30_000,
      everyMs: 100,
    });

    expect((await fetch(`http://127.0.0.1:${port}/healthz`)).status).toBe(200);
    const config = (await (await fetch(`http://127.0.0.1:${port}/__fake/config`)).json()) as Record<
      string,
      unknown
    >;
    expect(config).toMatchObject({
      pollsToSucceed: 2,
      defectEvery: 4,
      defectKinds: ['landscape', 'no_audio'],
    });

    r.child.kill('SIGTERM');
    expect(await r.exit).toBe(0);
    expect(r.stdout()).toContain('SÓ desenvolvimento e teste');
  });

  it.each([
    [{ CONNECTORS_MODE: 'real' }, 'só roda com CONNECTORS_MODE=fake'],
    [{ ALFRED_ENV: 'staging', NODE_ENV: 'production' }, 'só roda com ALFRED_ENV=local'],
    [{ ALFRED_ENV: 'production', NODE_ENV: 'production' }, 'só roda com ALFRED_ENV=local'],
    [
      { KLING_API_KEY_WRITE: 'valor-secreto-xyz' },
      'credencial de escrita no ambiente do fake-video',
    ],
    [{ VEO_API_KEY_WRITE: 'valor-secreto-xyz' }, 'credencial de escrita no ambiente do fake-video'],
    [{ FAKE_VIDEO_DEFECT_KINDS: 'inexistente' }, 'FAKE_VIDEO_DEFECT_KINDS'],
  ])('%o: não sobe', async (env, message) => {
    const r = startProcess(ENTRY, { NODE_ENV: 'development', ...env });
    expect(await r.exit).toBe(1);
    expect(r.stderr()).toContain(message);
    expect(r.stderr()).not.toContain('valor-secreto-xyz');
  });
});
