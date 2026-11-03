/**
 * Os workers do catálogo ponta a ponta DENTRO do Alfred (sem HTTP): o webhook vira evento no Ledger (aqui emitido pelo
 * papel `api_rw`, como a rota faz), o despachante o roteia por `SUBSCRIPTIONS`, o worker do `alfred-scheduler` relê o
 * produto na Shopify falsa e atualiza o espelho. Postgres e pg-boss reais.
 *
 *   INV-022  cada evento chega ao worker uma vez;
 *   INV-014  os workers nascem de `defineWorker` e param no kill switch nível 3;
 *   INV-004  o que o webhook diz (o GID) é dado: o produto é sempre relido na Shopify, nunca confiado ao evento.
 */
import { installQueueSchema, raiseKillswitch } from '@homefy/db';
import { createTestDatabase, type TestDatabase } from '@homefy/db/testing';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import {
  buildFixtureProducts,
  inventoryItemGid,
  productGid,
} from '../../src/connectors/shopify/fake';
import { ensureInitialSync } from '../../src/jobs/catalog/boot';
import { CATALOG_QUEUE_SPECS, CATALOG_QUEUES } from '../../src/jobs/catalog/queues';
import { CatalogSync, SYNC_LOCK } from '../../src/jobs/catalog/sync';
import { registerCatalogWorkers } from '../../src/jobs/catalog/workers';
import { emit } from '../../src/ledger/emit';
import { SUBSCRIPTIONS } from '../../src/ledger/subscriptions';
import { allQueueSpecs } from '../../src/queues';
import { makeFake } from '../connectors/support';
import { startInstance, waitFor, type Instance } from '../helpers';

const ROOMY = { maximumAvailable: 20_000, restoreRate: 1_000 };

let db: TestDatabase;
let inst: Instance;
let rig: ReturnType<typeof makeFake>;
let sync: CatalogSync;

beforeEach(async () => {
  db = await createTestDatabase();
  await installQueueSchema(db.admin, { queues: allQueueSpecs() });
  rig = makeFake({ server: { bucket: ROOMY } });
  inst = await startInstance(db, 'catalog-workers', SUBSCRIPTIONS, { sweepMs: 100 });
  await inst.dispatcher.start(); // roteia o Ledger para as filas do catálogo
  sync = new CatalogSync({ pool: inst.pool, reader: rig.reader, logger: rig.log });
  await registerCatalogWorkers({
    jobs: inst.queue,
    db: inst.pool,
    sync,
    logger: rig.log,
    pollingIntervalSeconds: 0.5,
  });
});
afterEach(async () => {
  await inst.close();
  await db.close();
});

const api = () => db.pool('api_rw');
const one = async <T extends object>(sql: string, params: unknown[] = []): Promise<T | undefined> =>
  (await db.admin.query<T>(sql, params)).rows[0];

/** O que a rota de webhook faz: grava o evento (ator `shopify`) com o GID e a hora que a Shopify informou. */
const webhookProductUpdated = (numericId: number, webhookId: string) =>
  emit(api(), {
    type: 'shopify.product.updated',
    subject: { type: 'product', id: productGid(numericId) },
    actor: 'shopify',
    payload: { gid: productGid(numericId), updatedAt: '2026-10-10T12:00:00Z', webhookId },
  });

describe('webhook de produto → espelho', () => {
  it('produto editado na loja: o evento chega ao worker, que relê o produto e atualiza o espelho', async () => {
    await sync.run('full');
    const target = buildFixtureProducts()[8]!;
    rig.server.store.update(target.numericId, { title: 'Titulo novo vindo do webhook' });

    const event = await webhookProductUpdated(target.numericId, 'wh-100');
    await waitFor('o espelho atualizar', async () => {
      const row = await one<{ title: string }>(
        'SELECT title FROM products WHERE shopify_gid = $1',
        [productGid(target.numericId)],
      );
      return row?.title === 'Titulo novo vindo do webhook';
    });

    // O espelho muda e, logo em seguida, o `catalog.synced` é gravado (duas gravações): numa máquina carregada o teste enxerga o
    // título novo antes do evento. Espera o evento em vez de contar com a ordem.
    const syncedQuery = `SELECT causation_id, payload FROM events
        WHERE type = 'catalog.synced' AND subject_id = 'shopify:product'`;
    await waitFor(
      'o catalog.synced do webhook',
      async () => (await one(syncedQuery)) !== undefined,
    );
    const synced = await one<{ causation_id: string; payload: { diff: { updated: number } } }>(
      syncedQuery,
    );
    expect(synced?.causation_id).toBe(event.id); // o evento do webhook causou a atualização do espelho
    expect(synced?.payload.diff.updated).toBe(1);
  });

  it('produto novo na loja: o evento de criação importa o produto', async () => {
    await sync.run('full');
    const fixture = buildFixtureProducts();
    rig.server.store.add({
      ...fixture[1]!,
      numericId: 8_100_000_005_555,
      handle: 'criado-por-webhook',
      title: 'Criado por webhook',
      variants: [
        {
          ...fixture[1]!.variants[0]!,
          numericId: 41_000_000_055_555,
          inventoryItemNumericId: 43_000_000_055_555,
        },
      ],
    });
    await emit(api(), {
      type: 'shopify.product.created',
      subject: { type: 'product', id: productGid(8_100_000_005_555) },
      actor: 'shopify',
      payload: {
        gid: productGid(8_100_000_005_555),
        updatedAt: '2026-10-10T12:00:00Z',
        webhookId: 'wh-200',
      },
    });

    await waitFor('o produto ser importado', async () => {
      const row = await one('SELECT 1 FROM products WHERE shopify_gid = $1', [
        productGid(8_100_000_005_555),
      ]);
      return row !== undefined;
    });
  });

  it('INV-004: o evento só diz QUAL produto; o conteúdo vem sempre da Shopify, nunca do webhook', async () => {
    await sync.run('full');
    const target = buildFixtureProducts()[3]!;
    // A loja NÃO mudou nada, mas o "webhook" afirma o contrário (e um produto que não existe).
    await webhookProductUpdated(target.numericId, 'wh-300');
    await webhookProductUpdated(8_100_000_077_777, 'wh-301');

    await waitFor('os dois eventos serem tratados', async () => {
      const { rows } = await db.admin.query(
        `SELECT 1 FROM pgboss.job WHERE name = $1 AND state = 'completed'`,
        [CATALOG_QUEUES.product],
      );
      return rows.length === 2;
    });
    const row = await one<{ title: string }>('SELECT title FROM products WHERE shopify_gid = $1', [
      productGid(target.numericId),
    ]);
    expect(row?.title).toBe(target.title); // intacto
    const count = await one<{ n: number }>('SELECT count(*)::int AS n FROM products');
    expect(count?.n).toBe(68); // o produto fantasma não foi inventado
  });
});

describe('webhook de estoque → espelho', () => {
  it('o evento traz só o item de estoque; o worker acha o produto e atualiza a variante', async () => {
    await sync.run('full');
    const target = buildFixtureProducts()[16]!;
    const item = target.variants[0]!.inventoryItemNumericId;
    rig.server.store.setInventory(item, 31);

    await emit(api(), {
      type: 'shopify.inventory.updated',
      subject: { type: 'inventory_item', id: inventoryItemGid(item) },
      actor: 'shopify',
      payload: { inventoryItemGid: inventoryItemGid(item), available: 31 },
    });

    await waitFor('a variante ser atualizada', async () => {
      const row = await one<{ inventory_qty: number }>(
        'SELECT inventory_qty FROM product_variants WHERE inventory_item_gid = $1',
        [inventoryItemGid(item)],
      );
      return row?.inventory_qty === 31;
    });
  });
});

describe('sincronização completa por fila', () => {
  it('a carga inicial do boot: enfileira, roda, e depois de sincronizado reiniciar não recarrega', async () => {
    expect(await ensureInitialSync(inst.pool, inst.queue)).toBe(true);

    await waitFor('a carga inicial terminar', async () => {
      const row = await one<{ n: number }>(
        `SELECT count(*)::int AS n FROM catalog_syncs WHERE status = 'succeeded'`,
      );
      return row?.n === 1;
    });
    const count = await one<{ n: number }>('SELECT count(*)::int AS n FROM products');
    expect(count?.n).toBe(68);
    expect(await ensureInitialSync(inst.pool, inst.queue)).toBe(false); // já sincronizado
  });

  it('já existe uma sincronização rodando: o job é concluído sem falha e sem sincronizar de novo', async () => {
    const holder = await inst.pool.connect();
    try {
      await holder.query('SELECT pg_advisory_lock($1, $2)', [SYNC_LOCK.class, SYNC_LOCK.id]);
      await inst.queue.send(CATALOG_QUEUES.sync, { kind: 'reconcile', trigger: 'schedule' });

      await waitFor('o job ser concluído', async () => {
        const row = await one<{ n: number }>(
          `SELECT count(*)::int AS n FROM pgboss.job WHERE name = $1 AND state = 'completed'`,
          [CATALOG_QUEUES.sync],
        );
        return row?.n === 1;
      });
      const syncs = await one<{ n: number }>('SELECT count(*)::int AS n FROM catalog_syncs');
      expect(syncs?.n).toBe(0);
    } finally {
      await holder.query('SELECT pg_advisory_unlock($1, $2)', [SYNC_LOCK.class, SYNC_LOCK.id]);
      holder.release();
    }
  });

  it('falha da Shopify: o job falha (para o pg-boss tentar de novo) e a queda é registrada', async () => {
    rig.server.store.scopes = ['read_products', 'read_inventory', 'write_products'];
    await inst.queue.send(CATALOG_QUEUES.sync, { kind: 'full', trigger: 'boot' });

    await waitFor('a falha ser registrada', async () => {
      const row = await one<{ n: number }>(
        `SELECT count(*)::int AS n FROM catalog_syncs WHERE status = 'failed'`,
      );
      return (row?.n ?? 0) >= 1;
    });
    const job = await one<{ state: string; retry_count: number }>(
      `SELECT state, retry_count FROM pgboss.job WHERE name = $1`,
      [CATALOG_QUEUES.sync],
    );
    expect(['retry', 'active', 'failed']).toContain(job?.state);
    const products = await one<{ n: number }>('SELECT count(*)::int AS n FROM products');
    expect(products?.n).toBe(0);
  });
});

describe('INV-014: kill switch nível 3', () => {
  it('congela os workers do catálogo: o evento fica sem ser tratado enquanto o nível for 3', async () => {
    await sync.run('full');
    const target = buildFixtureProducts()[5]!;
    rig.server.store.update(target.numericId, { title: 'Nao deve entrar' });
    await raiseKillswitch(api(), { level: 3, reason: 'teste do congelamento', actor: 'operator' });

    await webhookProductUpdated(target.numericId, 'wh-400');
    await new Promise((resolve) => setTimeout(resolve, 2_500)); // várias rodadas de polling (0,5 s)

    const row = await one<{ title: string }>('SELECT title FROM products WHERE shopify_gid = $1', [
      productGid(target.numericId),
    ]);
    expect(row?.title).toBe(target.title);
    const job = await one<{ n: number }>(
      `SELECT count(*)::int AS n FROM pgboss.job WHERE name = $1 AND state <> 'completed'`,
      [CATALOG_QUEUES.product],
    );
    expect(job?.n).toBeGreaterThan(0); // o job foi adiado, não perdido
  });
});

describe('filas e política de tentativas', () => {
  it('o migrador criou as três filas do catálogo com tentativas em espera crescente', async () => {
    const { rows } = await db.admin.query<{
      name: string;
      retry_limit: number;
      retry_delay: number;
      retry_backoff: boolean;
    }>(
      `SELECT name, retry_limit, retry_delay, retry_backoff FROM pgboss.queue WHERE name = ANY($1) ORDER BY name COLLATE "C"`,
      [Object.values(CATALOG_QUEUES)],
    );
    expect(rows).toHaveLength(3);
    for (const row of rows) {
      expect(row).toMatchObject({ retry_limit: 5, retry_delay: 60, retry_backoff: true });
    }
    expect(CATALOG_QUEUE_SPECS.map((q) => q.name).sort()).toEqual(rows.map((r) => r.name));
  });

  it('as filas do catálogo são alimentadas por tipos de evento reais do catálogo de eventos', () => {
    expect(SUBSCRIPTIONS['shopify.product.created'].map((s) => s.queue)).toEqual([
      CATALOG_QUEUES.product,
    ]);
    expect(SUBSCRIPTIONS['shopify.product.updated'].map((s) => s.queue)).toEqual([
      CATALOG_QUEUES.product,
    ]);
    expect(SUBSCRIPTIONS['shopify.inventory.updated'].map((s) => s.queue)).toEqual([
      CATALOG_QUEUES.inventory,
    ]);
    // Pedidos e reembolsos são do M6/M8: nenhum worker os consome ainda, e isso é de propósito.
    expect(SUBSCRIPTIONS['shopify.order.paid']).toEqual([]);
  });
});
