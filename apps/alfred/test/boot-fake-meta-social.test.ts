/**
 * O ponto de entrada REAL do `fake-meta-social` (`main.fake-meta-social.ts`, T-1611; INV-013, INV-001): sobe, atende o adaptador de verdade e
 * encerra limpo; e RECUSA subir com conectores reais, fora de `ALFRED_ENV=local` ou com um token de escrita no ambiente.
 */
import { createServer } from 'node:net';
import { fileURLToPath } from 'node:url';
import { describe, expect, it } from 'vitest';
import { createMetaSocialWriter } from '../src/connectors/meta-social/writer';
import { startProcess, waitFor } from './helpers';

const ENTRY = fileURLToPath(new URL('../src/main.fake-meta-social.ts', import.meta.url));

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

describe('boot do fake-meta-social', () => {
  it('sobe, recebe uma DM pelo adaptador de verdade, mostra no estado e encerra limpo com SIGTERM', async () => {
    const port = await freePort();
    const r = startProcess(ENTRY, {
      NODE_ENV: 'development',
      PORT: String(port),
      LOG_LEVEL: 'info',
    });
    await waitFor(
      'a Meta falsa das DMs subir',
      async () => r.stdout().includes('fake-meta-social no ar'),
      {
        timeoutMs: 30_000,
        everyMs: 100,
      },
    );
    const origin = `http://127.0.0.1:${port}`;
    const writer = createMetaSocialWriter({
      pageId: '100000000000001',
      pageToken: ['EAAfake', 'boot', '0123456789abcd'].join('_'),
      fakeOrigin: origin,
    });
    await writer.sendPrivateReply({ platform: 'instagram', commentId: '42', text: 'oi' });
    const state = (await (await fetch(`${origin}/__fake/state`)).json()) as {
      dms: { commentId: string }[];
    };
    expect(state.dms.map((d) => d.commentId)).toEqual(['42']);
    r.child.kill('SIGTERM');
    expect(await r.exit).toBe(0);
    expect(r.stdout()).toContain('SÓ desenvolvimento e teste');
  });

  it.each([
    [{ CONNECTORS_MODE: 'real' }, 'só roda com CONNECTORS_MODE=fake'],
    [{ ALFRED_ENV: 'staging', NODE_ENV: 'production' }, 'só roda com ALFRED_ENV=local'],
    [
      { META_SOCIAL_PAGE_TOKEN_WRITE: 'valor-secreto-xyz-0123456789' },
      'credencial de escrita no ambiente do fake-meta-social',
    ],
  ])('%o: não sobe', async (env, message) => {
    const r = startProcess(ENTRY, { NODE_ENV: 'development', ...env });
    expect(await r.exit).toBe(1);
    expect(r.stderr()).toContain(message);
    expect(r.stderr()).not.toContain('valor-secreto-xyz');
  });
});
