/**
 * O catálogo espelhado (M1, §5.2): o que cada papel pode escrever e o que ninguém pode. O sincronizador escreve só o
 * ESPELHO da Shopify, por privilégio de coluna; custo, fornecedor e estágio são do dono e do orquestrador.
 *   INV-006  nada do catálogo é apagado (produto que some ganha removed_at);
 *   INV-010  dinheiro é inteiro, e instantes são timestamptz;
 *   INV-021  privilégio mínimo, decidido por papel.
 */
import { PRODUCT_STAGES } from '@homefy/contracts';
import { uuidv7 } from '@homefy/core';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { createTestDatabase, type TestDatabase } from '../src/testing/harness';
import { dbError, expectDenied } from './helpers';

let db: TestDatabase;
beforeAll(async () => {
  db = await createTestDatabase();
});
afterAll(async () => {
  await db.close();
});

const scheduler = () => db.pool('scheduler_rw');

async function newProduct(over: Record<string, unknown> = {}): Promise<string> {
  const id = uuidv7();
  const row = {
    title: 'Luminária de teste',
    stage: 'INTAKE',
    shopify_gid: `gid://shopify/Product/${Math.floor(Math.random() * 1e9)}`,
    ...over,
  };
  const columns = ['id', ...Object.keys(row)];
  await scheduler().query(
    `INSERT INTO products (${columns.join(', ')}) VALUES (${columns.map((_, i) => `$${i + 1}`).join(', ')})`,
    [id, ...Object.values(row)],
  );
  return id;
}

describe('estágios do produto', () => {
  it('o tipo product_stage do banco tem exatamente os estágios dos contratos, na mesma ordem', async () => {
    const { rows } = await db.admin.query<{ stage: string }>(
      `SELECT e.enumlabel AS stage FROM pg_enum e JOIN pg_type t ON t.oid = e.enumtypid
        WHERE t.typname = 'product_stage' ORDER BY e.enumsortorder`,
    );
    expect(rows.map((r) => r.stage)).toEqual([...PRODUCT_STAGES]);
  });
});

describe('products: o sincronizador escreve só o espelho (INV-021)', () => {
  it('insere um produto novo e atualiza as colunas de espelho', async () => {
    const id = await newProduct();
    await scheduler().query(
      `UPDATE products SET title = 'Novo título', handle = 'novo-titulo', price_cents = 2499,
              shopify_status = 'ACTIVE', product_type = 'Luz', vendor = 'Homefy', tags = ARRAY['casa','luz'],
              seo_title = 's', seo_description = 'd', has_text = true, has_html = true, media_count = 3,
              content_hash = 'abc', shopify_created_at = now(), shopify_updated_at = now(),
              synced_at = now(), removed_at = NULL, updated_at = now()
        WHERE id = $1`,
      [id],
    );
    const { rows } = await db.admin.query(
      'SELECT title, price_cents, tags FROM products WHERE id = $1',
      [id],
    );
    expect(rows[0]).toMatchObject({
      title: 'Novo título',
      price_cents: 2499,
      tags: ['casa', 'luz'],
    });
  });

  it.each([
    ['unit_cost_cents', '500'],
    ['shipping_cost_cents', '300'],
    ['market', "'PT'"],
    ['source_url', "'https://fornecedor.example/x'"],
    ['regulated', 'true'],
    ['created_at', 'now()'],
  ])('NÃO consegue alterar %s (é do dono ou do orquestrador)', async (column, value) => {
    const id = await newProduct();
    await expectDenied(
      scheduler().query(`UPDATE products SET ${column} = ${value} WHERE id = $1`, [id]),
    );
  });

  // ADR-059 (G-202): o produto que só existia no Alfred ganha o endereço do rascunho que o X1 criou. Antes desta ADR o
  // `scheduler_rw` não tinha `UPDATE(shopify_gid)` e este arquivo provava a recusa pelo privilégio. Agora o privilégio existe (um
  // privilégio por coluna não sabe dizer "só quando está nulo") e quem impõe a regra é o gatilho `products_gid_guard` (migração
  // 0043): de nulo para um GID passa; trocar ou apagar um GID que já existe, não.
  it('liga o GID a um produto que ainda não tem endereço na loja, uma vez só; os outros papéis continuam sem poder', async () => {
    const id = uuidv7();
    await db.admin.query(
      `INSERT INTO products (id, title, stage) VALUES ($1, 'Só no Alfred', 'STAGED')`,
      [id],
    );
    const gid = `gid://shopify/Product/${Math.floor(Math.random() * 1e9)}`;
    const linked = await scheduler().query(
      'UPDATE products SET shopify_gid = $2 WHERE id = $1 AND shopify_gid IS NULL',
      [id, gid],
    );
    expect(linked.rowCount).toBe(1);
    // A mesma gravação de novo não troca nada: o produto já tem endereço.
    const again = await scheduler().query(
      `UPDATE products SET shopify_gid = 'gid://shopify/Product/2' WHERE id = $1 AND shopify_gid IS NULL`,
      [id],
    );
    expect(again.rowCount).toBe(0);
    // E sem a condição no comando, quem recusa é o banco: nem trocar, nem apagar.
    for (const value of ["'gid://shopify/Product/2'", 'NULL']) {
      const refused = await dbError(
        scheduler().query(`UPDATE products SET shopify_gid = ${value} WHERE id = $1`, [id]),
      );
      expect(refused.sqlstate).toBe('23000');
      expect(refused.tag).toBe('PRODUCT_GID_IMMUTABLE');
    }
    // Gravar o mesmo GID de novo (o que uma repetição faz) não é troca.
    await scheduler().query('UPDATE products SET shopify_gid = $2 WHERE id = $1', [id, gid]);
    const { rows } = await db.admin.query('SELECT shopify_gid FROM products WHERE id = $1', [id]);
    expect(rows[0]).toEqual({ shopify_gid: gid });

    for (const role of ['api_rw', 'agents_rw', 'executor_rw'] as const) {
      await expectDenied(
        db
          .pool(role)
          .query(`UPDATE products SET shopify_gid = 'gid://shopify/Product/3' WHERE id = $1`, [id]),
      );
    }

    // O administrador (migração, restauração de cópia, reparo à mão) não é barrado pela guarda.
    const repaired = await db.admin.query(
      `UPDATE products SET shopify_gid = NULL WHERE id = $1 RETURNING shopify_gid`,
      [id],
    );
    expect(repaired.rows[0]).toEqual({ shopify_gid: null });
  });

  it('os agentes e o executor não escrevem em products; a API só escreve os campos do dono (M2, ADR-033)', async () => {
    for (const role of ['agents_rw', 'executor_rw'] as const) {
      await expectDenied(
        db
          .pool(role)
          .query(`INSERT INTO products (id, title, stage) VALUES ($1, 'x', 'INTAKE')`, [uuidv7()]),
      );
      await expectDenied(db.pool(role).query(`UPDATE products SET title = 'x'`));
    }
    const api = db.pool('api_rw');
    // O espelho da Shopify e o estágio não são da API.
    await expectDenied(api.query(`UPDATE products SET title = 'x'`));
    await expectDenied(api.query(`UPDATE products SET stage = 'PUBLISHED'`));
    await expectDenied(api.query(`UPDATE products SET has_html = true`));
    await expectDenied(
      api.query(
        `INSERT INTO products (id, title, stage, has_html) VALUES ($1, 'x', 'SUBMITTED', true)`,
        [uuidv7()],
      ),
    );
  });

  it('o orquestrador (scheduler_rw) muda o estágio e a categoria, e nada do que é do dono', async () => {
    const id = await newProduct();
    await scheduler().query(
      `UPDATE products SET stage = 'INTELLIGENCE', category = 'kitchen' WHERE id = $1`,
      [id],
    );
    const { rows } = await db.admin.query('SELECT stage, category FROM products WHERE id = $1', [
      id,
    ]);
    expect(rows[0]).toEqual({ stage: 'INTELLIGENCE', category: 'kitchen' });
  });

  it('INV-006 · ninguém apaga produto, variante ou snapshot', async () => {
    const id = await newProduct();
    for (const role of ['api_rw', 'agents_rw', 'executor_rw', 'scheduler_rw'] as const) {
      await expectDenied(db.pool(role).query('DELETE FROM products WHERE id = $1', [id]));
      await expectDenied(db.pool(role).query('DELETE FROM product_variants'));
      await expectDenied(db.pool(role).query('DELETE FROM shopify_snapshots'));
    }
  });

  it('todos os papéis leem o catálogo', async () => {
    for (const role of ['api_rw', 'agents_rw', 'executor_rw', 'scheduler_rw'] as const) {
      for (const table of ['products', 'product_variants', 'shopify_snapshots', 'suppliers']) {
        await db.pool(role).query(`SELECT 1 FROM ${table} LIMIT 1`);
      }
    }
  });

  it('dinheiro é inteiro não negativo e o status só aceita os da Shopify', async () => {
    expect((await dbError(newProduct({ price_cents: -1 }))).sqlstate).toBe('23514');
    expect((await dbError(newProduct({ unit_cost_cents: -5 }))).sqlstate).toBe('23514');
    expect((await dbError(newProduct({ shopify_status: 'PUBLICADO' }))).sqlstate).toBe('23514');
    expect((await dbError(newProduct({ stage: 'INEXISTENTE' }))).sqlstate).toBe('22P02');
  });

  it('a Shopify identifica o produto por um GID único: o mesmo GID não entra duas vezes', async () => {
    await newProduct({ shopify_gid: 'gid://shopify/Product/42' });
    expect((await dbError(newProduct({ shopify_gid: 'gid://shopify/Product/42' }))).sqlstate).toBe(
      '23505',
    );
  });
});

describe('product_variants', () => {
  it('o sincronizador insere e atualiza variantes (preço em centavos, estoque, item de estoque único)', async () => {
    const productId = await newProduct();
    await scheduler().query(
      `INSERT INTO product_variants (shopify_gid, product_id, sku, title, price_cents, inventory_qty, inventory_item_gid, synced_at)
       VALUES ('gid://shopify/ProductVariant/1', $1, 'SKU-1', 'Padrão', 1999, 12, 'gid://shopify/InventoryItem/1', now())`,
      [productId],
    );
    await scheduler().query(
      `UPDATE product_variants SET inventory_qty = 7, removed_at = now() WHERE shopify_gid = 'gid://shopify/ProductVariant/1'`,
    );
    const { rows } = await db.admin.query(
      'SELECT inventory_qty, price_cents FROM product_variants',
    );
    expect(rows[0]).toMatchObject({ inventory_qty: 7, price_cents: 1999 });
    const dup = await dbError(
      scheduler().query(
        `INSERT INTO product_variants (shopify_gid, product_id, inventory_item_gid, synced_at)
         VALUES ('gid://shopify/ProductVariant/2', $1, 'gid://shopify/InventoryItem/1', now())`,
        [productId],
      ),
    );
    expect(dup.sqlstate).toBe('23505');
  });

  it('só o sincronizador escreve variantes', async () => {
    for (const role of ['api_rw', 'agents_rw', 'executor_rw'] as const) {
      await expectDenied(db.pool(role).query(`UPDATE product_variants SET sku = 'x'`));
    }
  });
});

describe('shopify_snapshots (a base de toda reversão)', () => {
  it('o sincronizador grava; o conteúdo não muda nunca mais (nem para o administrador)', async () => {
    const productId = await newProduct();
    const id = uuidv7();
    await scheduler().query(
      `INSERT INTO shopify_snapshots (id, product_id, reason, payload, content_hash)
       VALUES ($1, $2, 'initial', '{"descriptionHtml":"<p>antes</p>"}', 'h1')`,
      [id, productId],
    );

    for (const role of ['api_rw', 'agents_rw', 'executor_rw', 'scheduler_rw'] as const) {
      await expectDenied(
        db.pool(role).query(`UPDATE shopify_snapshots SET reason = 'nightly' WHERE id = $1`, [id]),
      );
    }
    // até quem é dono do esquema esbarra no gatilho
    const update = await dbError(
      db.admin.query(`UPDATE shopify_snapshots SET payload = '{}' WHERE id = $1`, [id]),
    );
    expect(update.message).toContain('shopify_snapshots is append-only');
    expect(
      (await dbError(db.admin.query('DELETE FROM shopify_snapshots WHERE id = $1', [id]))).message,
    ).toContain('append-only');
    expect((await dbError(db.admin.query('TRUNCATE shopify_snapshots'))).message).toContain(
      'append-only',
    );
  });

  it('o motivo é um dos três previstos', async () => {
    const productId = await newProduct();
    const bad = await dbError(
      scheduler().query(
        `INSERT INTO shopify_snapshots (id, product_id, reason, payload, content_hash) VALUES ($1, $2, 'por_capricho', '{}', 'h')`,
        [uuidv7(), productId],
      ),
    );
    expect(bad.sqlstate).toBe('23514');
  });

  it('só o sincronizador (initial, nightly) e o executor (pre_write, migração 0012) inserem; a API e os agentes, nunca', async () => {
    const productId = await newProduct();
    for (const role of ['api_rw', 'agents_rw'] as const) {
      await expectDenied(
        db
          .pool(role)
          .query(
            `INSERT INTO shopify_snapshots (id, product_id, reason, payload, content_hash) VALUES ($1, $2, 'pre_write', '{}', 'h')`,
            [uuidv7(), productId],
          ),
      );
    }
  });
});

describe('catalog_syncs e scheduled_runs', () => {
  it('o scheduler registra e conclui uma sincronização; a API só lê', async () => {
    const id = uuidv7();
    await scheduler().query(
      `INSERT INTO catalog_syncs (id, kind, status, correlation_id) VALUES ($1, 'full', 'running', $2)`,
      [id, uuidv7()],
    );
    await scheduler().query(
      `UPDATE catalog_syncs SET status = 'succeeded', finished_at = now(), products_seen = 68, created = 68, updated = 0, removed = 0 WHERE id = $1`,
      [id],
    );
    const { rows } = await db
      .pool('api_rw')
      .query('SELECT status, products_seen FROM catalog_syncs WHERE id = $1', [id]);
    expect(rows[0]).toMatchObject({ status: 'succeeded', products_seen: 68 });
    await expectDenied(db.pool('api_rw').query(`UPDATE catalog_syncs SET status = 'failed'`));
    expect(
      (
        await dbError(
          scheduler().query(`UPDATE catalog_syncs SET kind = 'inventado' WHERE id = $1`, [id]),
        )
      ).sqlstate,
    ).toBe('23514'); // o tipo da sincronização é 'full' ou 'reconcile'
  });

  it('cada execução agendada é reivindicada uma única vez, pela chave primária', async () => {
    const due = new Date('2026-10-11T09:00:00Z');
    await scheduler().query('INSERT INTO scheduled_runs (name, due_at) VALUES ($1, $2)', [
      'catalog.reconcile',
      due,
    ]);
    const again = await dbError(
      scheduler().query('INSERT INTO scheduled_runs (name, due_at) VALUES ($1, $2)', [
        'catalog.reconcile',
        due,
      ]),
    );
    expect(again.sqlstate).toBe('23505');
    // outro instante do mesmo job é outra execução
    await scheduler().query('INSERT INTO scheduled_runs (name, due_at) VALUES ($1, $2)', [
      'catalog.reconcile',
      new Date('2026-10-12T09:00:00Z'),
    ]);
    for (const role of ['api_rw', 'agents_rw', 'executor_rw'] as const) {
      await expectDenied(
        db.pool(role).query('INSERT INTO scheduled_runs (name, due_at) VALUES ($1, now())', ['x']),
      );
    }
  });
});
