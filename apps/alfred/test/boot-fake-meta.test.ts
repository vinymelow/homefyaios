/**
 * O ponto de entrada REAL do serviço `fake-meta` (`main.fake-meta.ts`), como processo (ADR-047 ponto 3; INV-013, INV-008): sobe, fala o MCP
 * pelo MESMO cliente que o scheduler e o executor usam, deixa o teste semear entidades e métricas e conferir o que a plataforma viu, e
 * encerra limpo; e RECUSA subir com conectores reais, fora de `ALFRED_ENV=local` ou com um token de verdade no ambiente.
 */
import { createServer } from 'node:net';
import { fileURLToPath } from 'node:url';
import { describe, expect, it } from 'vitest';
import { createMetaReaderFor } from '../src/connectors/meta';
import { createMetaWriterFor } from '../src/connectors/meta/writer-access';
import { startProcess, waitFor } from './helpers';

const ENTRY = fileURLToPath(new URL('../src/main.fake-meta.ts', import.meta.url));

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

describe('boot do fake-meta', () => {
  it('sobe, cria um rascunho pausado pelo escritor, lê pelo leitor, mostra as chamadas e encerra limpo com SIGTERM', async () => {
    const port = await freePort();
    const r = startProcess(ENTRY, {
      NODE_ENV: 'development',
      PORT: String(port),
      LOG_LEVEL: 'info',
    });
    await waitFor('a Meta falsa subir', async () => r.stdout().includes('fake-meta no ar'), {
      timeoutMs: 30_000,
      everyMs: 100,
    });
    const origin = `http://127.0.0.1:${port}`;
    expect((await fetch(`${origin}/healthz`)).status).toBe(200);

    const writer = createMetaWriterFor({ mode: 'fake', accountIds: [], fakeUrl: origin })!.writer;
    const reader = createMetaReaderFor({ mode: 'fake', accountIds: [], fakeUrl: origin })!;
    const account = (await reader.listAccounts())[0]!.externalId;
    const campaign = await writer.createCampaign({
      accountExternalId: account,
      clientRef: 'boot:c',
      name: 'TEST',
      objective: 'OUTCOME_SALES',
      budgetMode: 'ABO',
    });
    expect((await reader.listEntities(account)).map((e) => [e.externalId, e.status])).toEqual([
      [campaign.externalId, 'paused'],
    ]);

    const state = (await (await fetch(`${origin}/__fake/state`)).json()) as {
      calls: { tool: string; token: string }[];
    };
    expect(state.calls.find((c) => c.tool === 'create_campaign')?.token).toBe('write');
    expect(state.calls.find((c) => c.tool === 'list_ad_accounts')?.token).toBe('read');

    r.child.kill('SIGTERM');
    expect(await r.exit).toBe(0);
    expect(r.stdout()).toContain('SÓ desenvolvimento e teste');
  });

  it.each([
    [{ CONNECTORS_MODE: 'real' }, 'só roda com CONNECTORS_MODE=fake'],
    [{ ALFRED_ENV: 'staging', NODE_ENV: 'production' }, 'só roda com ALFRED_ENV=local'],
    [{ META_MCP_TOKEN_READ: 'valor-secreto-xyz' }, 'META_MCP_TOKEN_READ no ambiente do fake-meta'],
  ])('%o: não sobe', async (env, message) => {
    const r = startProcess(ENTRY, { NODE_ENV: 'development', ...env });
    expect(await r.exit).toBe(1);
    expect(r.stderr()).toContain(message);
    expect(r.stderr()).not.toContain('valor-secreto-xyz');
  });
});
