/**
 * `GET /api/products`, `/api/products/summary` e `/api/products/:id` (T-105): o catálogo que o Pipeline mostra, lido do
 * espelho que o sincronizador grava (Shopify falsa, 68 produtos), com o servidor real e o Postgres 17 real.
 *
 *   T-105  o filtro "sem HTML" lista exatamente os produtos pendentes;
 *   §11.1  listas paginadas por cursor, sem pular nem repetir; erros em problem+json;
 *   INV-010 dinheiro em centavos inteiros;
 *   a API só LÊ: nenhuma destas rotas escreve no catálogo.
 */
import {
  MACRO_STAGES,
  PipelineSummary,
  ProductDetail,
  ProductPage,
  type ProductSummary,
} from '@homefy/contracts';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import {
  buildFixtureProducts,
  FIXTURE_DRAFT_INDEXES,
  FIXTURE_NO_HTML_ACTIVE_INDEXES,
  productGid,
} from '../../src/connectors/shopify/fake';
import { CatalogSync } from '../../src/jobs/catalog/sync';
import { emit } from '../../src/ledger/emit';
import { SoftwareAuthenticator } from '../auth/authenticator';
import { get, registerFirstPasskey } from '../auth/flows';
import { makeFake } from '../connectors/support';
import { createTestApp, type TestApp } from './app';

const ROOMY = { maximumAvailable: 20_000, restoreRate: 1_000 };
const fixture = buildFixtureProducts();

let t: TestApp;
let cookie: string;
let sync: CatalogSync;
let rig: ReturnType<typeof makeFake>;

beforeAll(async () => {
  t = await createTestApp();
  cookie = (
    await registerFirstPasskey(
      t,
      new SoftwareAuthenticator({ rpId: t.config.webauthn.rpId, origin: t.config.jarvisOrigin }),
    )
  ).cookie;
  rig = makeFake({ server: { bucket: ROOMY } });
  sync = new CatalogSync({ pool: t.db.pool('scheduler_rw'), reader: rig.reader, logger: rig.log });
  await sync.run('full');
});
afterAll(async () => {
  await t.close();
});

const list = async (query = ''): Promise<ProductPage> => {
  const res = await get(t, `/api/products${query}`, cookie);
  expect(res.statusCode, res.body).toBe(200);
  return ProductPage.parse(res.json());
};
const titles = (page: ProductPage): string[] => page.items.map((p) => p.title);
const gidsOf = (page: ProductPage): string[] => page.items.map((p) => p.shopifyGid ?? '').sort();

describe('autenticação', () => {
  it.each([
    '/api/products',
    '/api/products/summary',
    `/api/products/${'0'.repeat(8)}-0000-7000-8000-000000000000`,
  ])('%s exige sessão', async (url) => {
    const res = await get(t, url);
    expect(res.statusCode).toBe(401);
    expect(res.headers['content-type']).toContain('application/problem+json');
  });
});

describe('GET /api/products', () => {
  it('lista os 68 produtos importados, no formato do contrato, em ordem estável', async () => {
    const page = await list();
    expect(page.items).toHaveLength(68);
    expect(page.nextCursor).toBeNull();
    expect(titles(page)).toEqual(fixture.map((p) => p.title)); // a ordem de importação (ID da Shopify)
    expect(page.items.every((p) => Number.isInteger(p.priceCents) && (p.priceCents ?? 0) > 0)).toBe(
      true,
    );
  });

  it('T-105 · o filtro "sem HTML" lista EXATAMENTE os produtos pendentes da loja', async () => {
    const page = await list('?filter=no_html');
    const expected = [...FIXTURE_DRAFT_INDEXES, ...FIXTURE_NO_HTML_ACTIVE_INDEXES]
      .map((i) => productGid(fixture[i]!.numericId))
      .sort();

    expect(gidsOf(page)).toEqual(expected);
    expect(page.items).toHaveLength(rig.server.store.counts().withoutHtml);
    expect(page.items.every((p) => !p.hasHtml && p.flags.includes('no_html'))).toBe(true);
    // E o contrário: quem tem página não aparece.
    const all = await list();
    for (const product of all.items.filter((p) => p.hasHtml)) {
      expect(page.items.map((p) => p.id)).not.toContain(product.id);
    }
  });

  it('os outros filtros: sem texto (inclui páginas só de imagem), rascunho, sem custo, sem fornecedor', async () => {
    expect((await list('?filter=no_text')).items).toHaveLength(29);
    const drafts = await list('?filter=draft');
    expect(drafts.items).toHaveLength(2);
    expect(drafts.items.every((p) => p.shopifyStatus === 'DRAFT')).toBe(true);
    expect((await list('?filter=no_cost')).items).toHaveLength(68); // o custo é do dono: entra vazio
    expect((await list('?filter=no_supplier')).items).toHaveLength(68);
    expect((await list('?filter=removed')).items).toHaveLength(0);
  });

  it('colunas do Pipeline: sem página em Entrada, com página em Publicado', async () => {
    const entry = await list('?macro=ENTRY');
    const published = await list('?macro=PUBLISHED');
    expect(entry.items).toHaveLength(26);
    expect(published.items).toHaveLength(42);
    expect(entry.items.every((p) => p.stage === 'INTAKE' && p.macroStage === 'ENTRY')).toBe(true);
    expect(published.items.every((p) => p.hasHtml && p.shopifyStatus === 'ACTIVE')).toBe(true);
    expect((await list('?macro=PUBLISHED&filter=no_html')).items).toHaveLength(0);
    expect((await list('?stage=INTAKE')).items).toHaveLength(26);
    expect((await list('?stage=TESTING')).items).toHaveLength(0);
  });

  it('busca por trecho do título ou do handle, sem distinguir maiúsculas, e trata % e _ como texto', async () => {
    expect(titles(await list('?q=SPICE'))).toEqual(['Expandable Spice Rack']);
    expect(titles(await list('?q=expandable-spice'))).toEqual(['Expandable Spice Rack']);
    expect(await list(`?q=${encodeURIComponent('%')}`)).toMatchObject({ items: [] });
    expect(await list(`?q=${encodeURIComponent('_')}`)).toMatchObject({ items: [] });
    expect((await list('?q=zzzz-nao-existe')).items).toEqual([]);
  });

  it('o filtro e a busca se combinam', async () => {
    const page = await list('?filter=no_html&q=rack');
    expect(page.items.length).toBeGreaterThan(0);
    expect(page.items.every((p) => !p.hasHtml && /rack/i.test(p.title + (p.handle ?? '')))).toBe(
      true,
    );
  });

  it('pagina por cursor percorrendo tudo sem repetir nem pular, na mesma ordem', async () => {
    const seen: ProductSummary[] = [];
    let cursor: string | null = null;
    let pages = 0;
    do {
      const page: ProductPage = await list(`?limit=25${cursor ? `&cursor=${cursor}` : ''}`);
      seen.push(...page.items);
      cursor = page.nextCursor;
      pages += 1;
      expect(page.items.length).toBeLessThanOrEqual(25);
    } while (cursor);

    expect(pages).toBe(3);
    expect(seen.map((p) => p.title)).toEqual(fixture.map((p) => p.title));
    expect(new Set(seen.map((p) => p.id)).size).toBe(68);
  });

  it('o cursor vale também com filtro', async () => {
    const first = await list('?filter=no_html&limit=10');
    expect(first.items).toHaveLength(10);
    expect(first.nextCursor).not.toBeNull();
    const rest = await list(`?filter=no_html&limit=100&cursor=${first.nextCursor}`);
    expect(first.items.length + rest.items.length).toBe(26);
    expect(rest.nextCursor).toBeNull();
  });

  it('parâmetros inválidos devolvem 400 em problem+json', async () => {
    for (const query of [
      '?limit=0',
      '?limit=201',
      '?filter=sem_html',
      '?stage=NADA',
      '?macro=X',
      '?cursor=@@',
    ]) {
      const res = await get(t, `/api/products${query}`, cookie);
      expect(res.statusCode, query).toBe(400);
      expect(res.headers['content-type']).toContain('application/problem+json');
    }
    const forged = Buffer.from(
      JSON.stringify({ t: "1'; DROP TABLE products; --", i: 'x' }),
    ).toString('base64url');
    const res = await get(t, `/api/products?cursor=${forged}`, cookie);
    expect(res.statusCode).toBe(400);
    expect(res.json()).toMatchObject({ code: 'products.bad_cursor' });
  });

  it('"desde quando neste estágio" é o instante do evento de estágio no Ledger', async () => {
    const [first] = (await list('?limit=1')).items;
    const { rows } = await t.db.admin.query<{ ts: Date }>(
      `SELECT ts FROM events WHERE type = 'product.stage.changed' AND subject_id = $1`,
      [first?.id],
    );
    expect(first?.stageSince).toBe(rows[0]?.ts.toISOString());
  });

  it('estoque e variantes: soma das variantes, contagem certa, produto com 12 variantes', async () => {
    const page = await list();
    for (const [i, product] of page.items.entries()) {
      const variants = fixture[i]!.variants;
      expect(product.variantCount, product.title).toBe(variants.length);
      expect(product.inventoryTotal, product.title).toBe(
        variants.reduce((s, v) => s + (v.inventoryQuantity ?? 0), 0),
      );
    }
    expect(Math.max(...page.items.map((p) => p.variantCount))).toBe(12);
  });
});

describe('GET /api/products/summary', () => {
  it('os números do Pipeline: colunas, pendências e a última sincronização', async () => {
    const res = await get(t, '/api/products/summary', cookie);
    expect(res.statusCode).toBe(200);
    const summary = PipelineSummary.parse(res.json());

    expect(summary.total).toBe(68);
    expect(summary.removed).toBe(0);
    expect(summary.byMacro).toEqual({
      ...Object.fromEntries(MACRO_STAGES.map((m) => [m, 0])),
      ENTRY: 26,
      PUBLISHED: 42,
    });
    expect(summary.pending).toEqual({
      noHtml: 26,
      noText: 29,
      draft: 2,
      noCost: 68,
      noSupplier: 68,
    });
    expect(summary.lastSync).toMatchObject({
      kind: 'full',
      status: 'succeeded',
      created: 68,
      updated: 0,
      removed: 0,
      error: null,
    });
    // Os números do resumo batem com o que as listas filtradas devolvem.
    expect(summary.pending.noHtml).toBe((await list('?filter=no_html')).items.length);
    expect(summary.pending.noText).toBe((await list('?filter=no_text')).items.length);
    expect(summary.byMacro.ENTRY).toBe((await list('?macro=ENTRY')).items.length);
  });

  it('banco sem nenhuma sincronização: zeros e lastSync nulo', async () => {
    const empty = await createTestApp();
    try {
      const phone = new SoftwareAuthenticator({
        rpId: empty.config.webauthn.rpId,
        origin: empty.config.jarvisOrigin,
      });
      const { cookie: c } = await registerFirstPasskey(empty, phone);
      const summary = PipelineSummary.parse((await get(empty, '/api/products/summary', c)).json());
      expect(summary).toMatchObject({ total: 0, removed: 0, lastSync: null });
      expect(Object.values(summary.byMacro).every((n) => n === 0)).toBe(true);
      expect((await get(empty, '/api/products', c)).json()).toEqual({
        items: [],
        nextCursor: null,
      });
    } finally {
      await empty.close();
    }
  });
});

describe('GET /api/products/:id', () => {
  it('o detalhe: espelho completo, variantes, instantâneo e a linha do tempo do Ledger', async () => {
    const target = fixture[7]!; // o produto com 12 variantes
    const gid = productGid(target.numericId);
    const [summary] = (await list(`?q=${encodeURIComponent(target.title)}`)).items;

    // Um webhook chegou para este produto (o evento tem o GID como assunto, não o id interno).
    await emit(t.pool, {
      type: 'shopify.product.updated',
      subject: { type: 'product', id: gid },
      actor: 'shopify',
      payload: { gid, updatedAt: '2026-10-10T12:00:00Z', webhookId: 'wh-detail' },
    });

    const res = await get(t, `/api/products/${summary?.id}`, cookie);
    expect(res.statusCode, res.body).toBe(200);
    const detail = ProductDetail.parse(res.json());

    expect(detail).toMatchObject({
      id: summary?.id,
      title: target.title,
      handle: target.handle,
      shopifyGid: gid,
      vendor: target.vendor,
      productType: target.productType,
      tags: target.tags,
      market: 'US',
      regulated: false,
      unitCostCents: null,
      hasSupplier: false,
    });
    expect(detail.variants).toHaveLength(12);
    expect(detail.variants.every((v) => Number.isInteger(v.priceCents))).toBe(true);
    expect(detail.snapshots.count).toBe(1);
    const types = detail.timeline.map((e) => e.type);
    expect(types).toEqual(['shopify.product.updated', 'product.stage.changed']); // do mais novo para o mais antigo
    expect(detail.timeline[1]?.payload).toMatchObject({ from: null, to: 'PUBLISHED' });
  });

  it('produto que não existe: 404; id que não é UUID: 400', async () => {
    const missing = await get(t, '/api/products/0197a5c0-0000-7000-8000-00000000dead', cookie);
    expect(missing.statusCode).toBe(404);
    expect(missing.json()).toMatchObject({ code: 'product.not_found' });
    expect((await get(t, '/api/products/nao-e-um-uuid', cookie)).statusCode).toBe(400);
  });
});

describe('o que some da loja não é apagado (INV-006)', () => {
  it('produto removido sai da lista e do resumo, mas aparece no filtro "removido" com o detalhe intacto', async () => {
    const own = await createTestApp();
    try {
      const phone = new SoftwareAuthenticator({
        rpId: own.config.webauthn.rpId,
        origin: own.config.jarvisOrigin,
      });
      const { cookie: c } = await registerFirstPasskey(own, phone);
      const fake = makeFake({ server: { bucket: ROOMY } });
      let now = new Date('2026-10-10T12:00:00Z');
      const s = new CatalogSync({
        pool: own.db.pool('scheduler_rw'),
        reader: fake.reader,
        clock: () => now,
      });
      await s.run('full');
      fake.server.store.remove(fixture[3]!.numericId);
      now = new Date(now.getTime() + 86_400_000);
      await s.run('reconcile');

      const page = ProductPage.parse((await get(own, '/api/products', c)).json());
      expect(page.items).toHaveLength(67);
      const summary = PipelineSummary.parse((await get(own, '/api/products/summary', c)).json());
      expect(summary).toMatchObject({ total: 67, removed: 1 });
      expect(summary.lastSync).toMatchObject({
        kind: 'reconcile',
        status: 'succeeded',
        removed: 1,
      });

      const removed = ProductPage.parse((await get(own, '/api/products?filter=removed', c)).json());
      expect(removed.items).toHaveLength(1);
      expect(removed.items[0]).toMatchObject({
        title: fixture[3]!.title,
        removed: true,
        flags: expect.arrayContaining(['removed']),
      });
      expect((await get(own, `/api/products/${removed.items[0]?.id}`, c)).statusCode).toBe(200);
    } finally {
      await own.close();
    }
  });

  it('uma sincronização que falhou aparece no resumo, com o motivo', async () => {
    const own = await createTestApp();
    try {
      const phone = new SoftwareAuthenticator({
        rpId: own.config.webauthn.rpId,
        origin: own.config.jarvisOrigin,
      });
      const { cookie: c } = await registerFirstPasskey(own, phone);
      const fake = makeFake({ server: { bucket: ROOMY } });
      fake.server.store.scopes = ['read_products', 'read_inventory', 'write_products'];
      const s = new CatalogSync({ pool: own.db.pool('scheduler_rw'), reader: fake.reader });
      await s.run('full').catch(() => undefined);

      const summary = PipelineSummary.parse((await get(own, '/api/products/summary', c)).json());
      expect(summary.total).toBe(0);
      expect(summary.lastSync).toMatchObject({ status: 'failed' });
      expect(summary.lastSync?.error).toContain('escopo de escrita');
    } finally {
      await own.close();
    }
  });
});
