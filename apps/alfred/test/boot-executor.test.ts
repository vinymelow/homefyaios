/**
 * O ponto de entrada REAL do `alfred-executor` (`main.executor.ts`), como processo, falando com a Shopify falsa DE REDE
 * (`main.fake-shopify.ts`, ADR-037) como falaria com a loja: sobe como `executor_rw`, relê a proposta liberada pela varredura e
 * escreve de verdade `productUpdate` com o token de ESCRITA (nenhuma outra mutação); encerra limpo. Recusa o papel errado, a
 * chave da Anthropic e o modo real sem os tokens (INV-001).
 */
import { createServer } from 'node:net';
import { fileURLToPath } from 'node:url';
import { afterEach, describe, expect, it } from 'vitest';
import { normalizeHtml } from '../src/executors/content';
import { startProcess, waitFor } from './helpers';
import { createExecRig, type ExecRig } from './executors/support';

const EXECUTOR = fileURLToPath(new URL('../src/main.executor.ts', import.meta.url));
const FAKE_SHOPIFY = fileURLToPath(new URL('../src/main.fake-shopify.ts', import.meta.url));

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

let ctx: ExecRig | undefined;
afterEach(async () => {
  await ctx?.close();
  ctx = undefined;
});

interface Recorded {
  kind: 'query' | 'mutation' | null;
  tokenKind: 'read' | 'write' | null;
  fields: string[];
}

describe('boot do alfred-executor', () => {
  it('sobe como executor_rw, executa a proposta liberada contra a loja falsa de rede e encerra limpo com SIGTERM', async () => {
    ctx = await createExecRig();
    const port = await freePort();
    const store = `http://127.0.0.1:${port}`;
    const shop = startProcess(FAKE_SHOPIFY, {
      NODE_ENV: 'development',
      PORT: String(port),
      LOG_LEVEL: 'info',
    });
    await waitFor('a loja falsa subir', async () => shop.stdout().includes('fake-shopify no ar'), {
      timeoutMs: 30_000,
      everyMs: 100,
    });
    const executor = startProcess(EXECUTOR, {
      DATABASE_URL: ctx.rig.db.url('executor_rw'),
      NODE_ENV: 'test',
      LOG_LEVEL: 'info',
      SHOPIFY_FAKE_URL: store,
      EXECUTOR_SWEEP_SECONDS: '5',
    });
    try {
      await waitFor(
        'o alfred-executor subir',
        async () => executor.stdout().includes('alfred-executor no ar'),
        {
          timeoutMs: 30_000,
          everyMs: 100,
        },
      );
      expect(executor.stdout()).toContain('falsa (sem loja de verdade)');
      expect(executor.stdout()).toContain('write_products');

      // O dono aprovou; nenhum despachante está ligado neste teste, então só a VARREDURA do executor acha a proposta.
      const x = await ctx.approved();
      await waitFor(
        'o executor concluir a publicação',
        async () => (await ctx?.state(x.proposalId))?.status === 'executed',
        { timeoutMs: 40_000, everyMs: 200 },
      );

      // O que a loja de rede recebeu: leituras com o token de leitura e UMA escrita, `productUpdate`, com o de escrita.
      const requests = (await (await fetch(`${store}/__fake/requests`)).json()) as Recorded[];
      expect(
        requests.filter((r) => r.kind === 'mutation').map((r) => [r.fields, r.tokenKind]),
      ).toEqual([[['productUpdate'], 'write']]);
      expect(requests.some((r) => r.kind === 'query' && r.tokenKind === 'read')).toBe(true);
      const live = (await (await fetch(`${store}/__fake/products/${x.numericId}`)).json()) as {
        descriptionHtml: string;
      };
      expect(normalizeHtml(live.descriptionHtml)).not.toBe(normalizeHtml(x.before.descriptionHtml));

      executor.child.kill('SIGTERM');
      expect(await executor.exit).toBe(0);
      expect(executor.stdout()).not.toContain('erro interno da fila');
      expect(executor.stdout()).not.toContain(new URL(ctx.rig.db.url('executor_rw')).password);
    } finally {
      executor.child.kill('SIGKILL');
      shop.child.kill('SIGTERM');
      await shop.exit;
    }
  });

  it('conectado como outro papel: não sobe (privilégio mínimo)', async () => {
    ctx = await createExecRig();
    const r = startProcess(EXECUTOR, {
      DATABASE_URL: ctx.rig.db.url('scheduler_rw'),
      NODE_ENV: 'test',
    });
    expect(await r.exit).toBe(1);
    expect(r.stderr()).toContain('precisa conectar como "executor_rw"');
  });

  it('INV-001 · a chave da Anthropic no ambiente: não sobe, e não repete o valor', async () => {
    ctx = await createExecRig();
    const r = startProcess(EXECUTOR, {
      DATABASE_URL: ctx.rig.db.url('executor_rw'),
      NODE_ENV: 'test',
      ANTHROPIC_API_KEY: 'sk-valor-secreto-xyz',
    });
    expect(await r.exit).toBe(1);
    expect(r.stderr()).toContain('o executor não roda modelo de linguagem');
    expect(r.stderr()).not.toContain('sk-valor-secreto-xyz');
  });

  it('ADR-053: modo real sem NENHUMA credencial SOBE (nada de laço de reinício), com cada integração desligada e o que falta', async () => {
    ctx = await createExecRig();
    const r = startProcess(EXECUTOR, {
      DATABASE_URL: ctx.rig.db.url('executor_rw'),
      NODE_ENV: 'production',
      ALFRED_ENV: 'staging',
      CONNECTORS_MODE: 'real',
      DREAMINA_HOME: '/dev/null/dreamina', // sem o volume: a Dreamina fica desligada, o resto segue
    });
    await waitFor(
      'o alfred-executor subir degradado',
      async () => r.stdout().includes('alfred-executor no ar'),
      { timeoutMs: 30_000, everyMs: 100 },
    );
    expect(r.stdout()).toContain('não conectada (X1 desligado)');
    const { rows } = await ctx.rig.db
      .pool('api_rw')
      .query<{ integration: string; state: string; missing: string[] }>(
        `SELECT integration, state, missing FROM process_integrations WHERE process = 'alfred-executor'`,
      );
    const state = Object.fromEntries(rows.map((x) => [x.integration, x]));
    expect(state.shopify).toMatchObject({
      state: 'off',
      missing: [
        'shopify.shop_domain',
        'shopify.client_id',
        'shopify.client_secret',
        'shopify.write_client_id',
        'shopify.write_client_secret',
      ],
    });
    expect(state.whatsapp).toMatchObject({ state: 'off' });
    expect(state.storage).toMatchObject({ state: 'off' });
    expect(state.meta).toMatchObject({ state: 'off' });
    expect(state.dreamina).toMatchObject({ state: 'off' });
    r.child.kill('SIGTERM');
    expect(await r.exit).toBe(0);
  });
});
