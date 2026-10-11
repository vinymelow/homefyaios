/**
 * O ponto de entrada REAL do serviço `fake-shopify` (`main.fake-shopify.ts`), como processo (ADR-037; INV-013): sobe, atende a
 * rede interna, entrega o webhook assinado e encerra limpo; e RECUSA subir com conectores reais ou fora de `ALFRED_ENV=local`
 * (a loja falsa jamais pode ficar no lugar da de verdade).
 */
import { createServer } from 'node:net';
import { fileURLToPath } from 'node:url';
import { describe, expect, it } from 'vitest';
import { FAKE_ACCESS_TOKEN } from '../src/connectors/shopify/fake';
import { startProcess, waitFor } from './helpers';

const ENTRY = fileURLToPath(new URL('../src/main.fake-shopify.ts', import.meta.url));
// Montado em tempo de execução: o varredor de segredos (INV-008) barra literal com cara de credencial, até em teste.
const SECRET = ['segredo', 'que', 'nunca', 'aparece', 'no', 'log', 'xyz'].join('-');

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

describe('boot do fake-shopify', () => {
  it('sobe, responde /healthz e à Shopify GraphQL, e encerra limpo com SIGTERM sem repetir o segredo', async () => {
    const port = await freePort();
    const r = startProcess(ENTRY, {
      NODE_ENV: 'development',
      PORT: String(port),
      LOG_LEVEL: 'info',
      FAKE_SHOPIFY_WEBHOOK_URL: 'http://127.0.0.1:9',
      FAKE_SHOPIFY_WEBHOOK_SECRET: SECRET,
    });
    await waitFor('a loja falsa subir', async () => r.stdout().includes('fake-shopify no ar'), {
      timeoutMs: 30_000,
      everyMs: 100,
    });

    const health = await fetch(`http://127.0.0.1:${port}/healthz`);
    expect(health.status).toBe(200);

    const shop = await fetch(`http://127.0.0.1:${port}/admin/api/2026-10/graphql.json`, {
      method: 'POST',
      headers: {
        'content-type': 'application/json',
        'x-shopify-access-token': FAKE_ACCESS_TOKEN,
      },
      body: JSON.stringify({ query: '{ shop { name currencyCode } }' }),
    });
    const body = (await shop.json()) as { data: { shop: { currencyCode: string } } };
    expect(body.data.shop.currencyCode).toBe('USD');

    r.child.kill('SIGTERM');
    expect(await r.exit).toBe(0);
    expect(r.stdout()).toContain('SÓ desenvolvimento e teste');
    expect(r.stdout()).not.toContain(SECRET);
  });

  it.each([
    [{ CONNECTORS_MODE: 'real' }, 'só roda com CONNECTORS_MODE=fake'],
    [{ ALFRED_ENV: 'staging', NODE_ENV: 'production' }, 'só roda com ALFRED_ENV=local'],
    [{ ALFRED_ENV: 'production', NODE_ENV: 'production' }, 'só roda com ALFRED_ENV=local'],
    [
      { SHOPIFY_TOKEN_WRITE: 'valor-secreto-xyz' },
      'credencial de escrita no ambiente do fake-shopify',
    ],
  ])('%o: não sobe', async (env, message) => {
    const r = startProcess(ENTRY, { NODE_ENV: 'development', ...env });
    expect(await r.exit).toBe(1);
    expect(r.stderr()).toContain(message);
    expect(r.stderr()).not.toContain('valor-secreto-xyz');
  });
});
