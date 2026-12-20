/**
 * O ponto de entrada REAL do `alfred-scheduler` (`main.scheduler.ts`), como processo: sobe com o papel `scheduler_rw`,
 * despacha de verdade os eventos do Ledger (INV-022, ponta a ponta) e encerra limpo. Recusa o papel errado e
 * credencial de escrita (INV-001).
 */
import { fileURLToPath } from 'node:url';
import { installQueueSchema } from '@homefy/db';
import { createTestDatabase, type TestDatabase } from '@homefy/db/testing';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { allQueueSpecs } from '../src/queues';
import { emitSample, startProcess, waitFor } from './helpers';

const ENTRY = fileURLToPath(new URL('../src/main.scheduler.ts', import.meta.url));

const run = (env: Record<string, string>) => startProcess(ENTRY, env);

describe('boot do alfred-scheduler', () => {
  let db: TestDatabase;
  beforeAll(async () => {
    db = await createTestDatabase();
    await installQueueSchema(db.admin, { queues: allQueueSpecs() }); // o migrador cria as filas; aqui, o teste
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

  it('ADR-053: produção sem loja, Meta nem sinal de vida SOBE e diz o que falta em Conexões (§17.4 vira um aviso na tela Saúde)', async () => {
    const r = run({
      NODE_ENV: 'production',
      ALFRED_ENV: 'production',
      CONNECTORS_MODE: 'real',
      DATABASE_URL: db.url('scheduler_rw'),
    });
    await waitFor(
      'o alfred-scheduler subir degradado',
      async () => r.stdout().includes('alfred-scheduler no ar'),
      { timeoutMs: 30_000, everyMs: 100 },
    );
    expect(r.stdout()).toContain('não conectada (Conexões)');
    const { rows } = await db
      .pool('api_rw')
      .query<{ integration: string; state: string; missing: string[] }>(
        `SELECT integration, state, missing FROM process_integrations WHERE process = 'alfred-scheduler' ORDER BY integration`,
      );
    expect(rows).toEqual([
      { integration: 'healthchecks', state: 'off', missing: ['healthchecks.ping_url'] },
      { integration: 'meta', state: 'off', missing: ['meta.token_read', 'meta.ad_account_id'] },
      // ADR-074: a lista de posts publicados espera o token de LEITURA da Página.
      {
        integration: 'meta_social_posts',
        state: 'off',
        missing: ['meta_social.page_token_read', 'meta_social.page_id', 'meta_social.ig_user_id'],
      },
      {
        integration: 'shopify',
        state: 'off',
        missing: ['shopify.shop_domain', 'shopify.client_id', 'shopify.client_secret'],
      },
    ]);
    r.child.kill('SIGTERM');
    expect(await r.exit).toBe(0);
  });
});
