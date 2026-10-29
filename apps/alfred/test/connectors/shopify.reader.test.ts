/**
 * O leitor da Shopify (T-101) contra a Shopify FALSA, que executa as consultas de verdade (graphql-js) e imita o custo,
 * o balde e as falhas da loja. O tempo é virtual: esperar custa zero.
 *
 *   INV-004  resposta fora do contrato é rejeitada (zod), nunca gravada;
 *   INV-007  a versão da API é fixa; destino, redirecionamento e prazo são travados;
 *   INV-010  dinheiro vira centavo inteiro;
 *   INV-001  token com escopo de escrita é recusado;
 *   INV-008  o token nunca aparece no log.
 */
import { ValidationError } from '@homefy/core';
import { describe, expect, it } from 'vitest';
import { ShopifyCostExceededError, ShopifyError } from '../../src/connectors/shopify/errors';
import {
  FAKE_ACCESS_TOKEN,
  FAKE_SHOP_DOMAIN,
  FIXTURE_MANY_VARIANTS,
  FIXTURE_MANY_VARIANTS_INDEX,
  FIXTURE_TITLES,
  buildFixtureProducts,
  productGid,
} from '../../src/connectors/shopify/fake';
import { createShopifyReader } from '../../src/connectors/shopify/client';
import { guardedFetch } from '../../src/connectors/shopify/transport';
import { estimateProductsPageCost } from '../../src/connectors/shopify/queries';
import { SHOPIFY_API_VERSION } from '../../src/connectors/shopify/version';
import { makeFake } from './support';

async function collect<T>(iterable: AsyncIterable<T>): Promise<T[]> {
  const out: T[] = [];
  for await (const item of iterable) out.push(item);
  return out;
}

const pageRequests = (rig: ReturnType<typeof makeFake>) =>
  rig.server.requests.filter((r) => r.name === 'CatalogProductsPage');

describe('catálogo completo', () => {
  it('lê os 68 produtos em páginas de 25, em ordem de ID, e normaliza cada um', async () => {
    const rig = makeFake();
    const products = await collect(rig.reader.products());

    expect(products).toHaveLength(68);
    expect(pageRequests(rig).map((r) => r.variables.first)).toEqual([25, 25, 25]);
    expect(products.map((p) => p.title)).toEqual([...FIXTURE_TITLES]);
    expect(new Set(products.map((p) => p.gid)).size).toBe(68);
    expect(products[0]?.gid).toBe(productGid(8_100_000_000_001));
  });

  it('a contagem que o Pipeline mostra bate com a da loja: 66 ativos, 2 rascunhos, 26 sem HTML, 29 sem texto', async () => {
    const rig = makeFake();
    const products = await collect(rig.reader.products());
    const truth = rig.server.store.counts();

    expect(truth).toEqual({
      total: 68,
      active: 66,
      draft: 2,
      archived: 0,
      withoutHtml: 26,
      withoutText: 29,
    });
    expect(products.filter((p) => p.status === 'ACTIVE')).toHaveLength(truth.active);
    expect(products.filter((p) => p.status === 'DRAFT')).toHaveLength(truth.draft);
    expect(products.filter((p) => !p.hasHtml)).toHaveLength(truth.withoutHtml);
    expect(products.filter((p) => !p.hasText)).toHaveLength(truth.withoutText);
    // Uma página só com imagem tem HTML e não tem texto: é a diferença entre os dois números.
    expect(products.filter((p) => p.hasHtml && !p.hasText)).toHaveLength(3);
  });

  it('traz TODAS as variantes de um produto que tem mais do que a primeira fatia', async () => {
    const rig = makeFake();
    const products = await collect(rig.reader.products());
    const many = products[FIXTURE_MANY_VARIANTS_INDEX];

    expect(many?.variants).toHaveLength(FIXTURE_MANY_VARIANTS);
    expect(new Set(many?.variants.map((v) => v.gid)).size).toBe(FIXTURE_MANY_VARIANTS);
    const followUps = rig.server.requests.filter((r) => r.name === 'CatalogProductVariants');
    expect(followUps).toHaveLength(1);
    expect(followUps[0]?.variables).toMatchObject({ id: many?.gid, first: 50 });
  });

  it('dinheiro vira centavo inteiro e o preço do produto é o menor entre as variantes (INV-010)', async () => {
    const rig = makeFake();
    const fixture = buildFixtureProducts();
    const products = await collect(rig.reader.products());

    for (const [i, product] of products.entries()) {
      const expected = fixture[i]!.variants.map((v) => Math.round(Number(v.price) * 100));
      expect(product.variants.map((v) => v.priceCents)).toEqual(expected);
      expect(product.priceCents).toBe(Math.min(...expected));
      for (const v of product.variants) expect(Number.isInteger(v.priceCents)).toBe(true);
    }
  });

  it('o hash do conteúdo é estável e muda quando o conteúdo muda', async () => {
    const rig = makeFake();
    const before = await collect(rig.reader.products());
    const again = await collect(rig.reader.products());
    expect(again.map((p) => p.contentHash)).toEqual(before.map((p) => p.contentHash));
    expect(new Set(before.map((p) => p.contentHash)).size).toBe(68);

    const target = before[10]!;
    rig.server.store.update(8_100_000_000_011, { title: 'Titulo novo' });
    const changed = await rig.reader.product(target.gid);
    expect(changed?.title).toBe('Titulo novo');
    expect(changed?.contentHash).not.toBe(target.contentHash);

    // Estoque também é conteúdo (a reconciliação precisa notar um webhook de estoque perdido).
    const variant = target.variants[0]!;
    rig.server.store.setInventory(Number(variant.inventoryItemGid.split('/').pop()), 777);
    const restocked = await rig.reader.product(target.gid);
    expect(restocked?.variants[0]?.inventoryQuantity).toBe(777);
  });
});

describe('controle de custo', () => {
  it('a estimativa do leitor é igual ao custo que a loja cobra pela mesma consulta', async () => {
    for (const first of [1, 10, 25, 39, 40, 50]) {
      const rig = makeFake({
        reader: { pageSize: first },
        server: {
          maxSingleQueryCost: 100_000,
          bucket: { maximumAvailable: 100_000, restoreRate: 1000 },
        },
      });
      await rig.reader.products().next();
      expect(pageRequests(rig)[0]?.requestedCost).toBe(estimateProductsPageCost(first, 10));
    }
  });

  it('pede 25 por página porque 50 passa do teto de 1.000 pontos (e o leitor encolhe sozinho se alguém pedir 50)', async () => {
    expect(estimateProductsPageCost(25, 10)).toBe(627);
    expect(estimateProductsPageCost(50, 10)).toBe(1252);

    const rig = makeFake({ reader: { pageSize: 50 } });
    const products = await collect(rig.reader.products());
    expect(products).toHaveLength(68);
    // O balde inteiro tem 1.000: 1.252 nem sai do processo; a primeira consulta que chega à loja já é de 25.
    expect(pageRequests(rig).map((r) => r.variables.first)).toEqual([25, 25, 25]);
    expect(rig.server.stats.costExceeded).toBe(0);
    expect(rig.log.entries.some((e) => e.level === 'warn' && e.msg?.includes('reduzindo'))).toBe(
      true,
    );
  });

  it('quando é a Shopify que recusa por custo (MAX_COST_EXCEEDED), a página encolhe e a leitura termina', async () => {
    const rig = makeFake({ server: { maxSingleQueryCost: 500 } });
    const products = await collect(rig.reader.products());

    expect(products).toHaveLength(68);
    expect(rig.server.stats.costExceeded).toBeGreaterThan(0);
    const sizes = pageRequests(rig).map((r) => r.variables.first as number);
    expect(sizes[0]).toBe(25);
    expect(sizes.at(-1)).toBeLessThanOrEqual(12);
    for (const r of pageRequests(rig).filter((r) => (r.variables.first as number) <= 12)) {
      expect(r.requestedCost).toBeLessThanOrEqual(500);
    }
  });

  it('espera o balde encher entre as páginas e nunca leva THROTTLED', async () => {
    const rig = makeFake({ server: { bucket: { maximumAvailable: 700, restoreRate: 50 } } });
    const products = await collect(rig.reader.products());

    expect(products).toHaveLength(68);
    expect(rig.server.stats.throttled).toBe(0);
    expect(rig.clock.totalSleptMs).toBeGreaterThan(1_000);
  });

  it('com o balde grande não espera nada', async () => {
    const rig = makeFake({ server: { bucket: { maximumAvailable: 20_000, restoreRate: 1000 } } });
    await collect(rig.reader.products());
    expect(rig.clock.slept).toEqual([]);
  });
});

describe('falhas e tentativas', () => {
  it('THROTTLED: espera e tenta de novo', async () => {
    const rig = makeFake();
    rig.server.faults.push({ kind: 'throttled' });
    const product = await rig.reader.product(productGid(8_100_000_000_001));

    expect(product?.title).toBe(FIXTURE_TITLES[0]);
    expect(rig.server.stats.throttled).toBe(1);
    expect(rig.clock.slept).toContain(1_000);
  });

  it('HTTP 503 duas vezes e depois sucesso: espera 1 s, depois 2 s', async () => {
    const rig = makeFake();
    rig.server.faults.push({ kind: 'http', status: 503 }, { kind: 'http', status: 503 });
    const product = await rig.reader.product(productGid(8_100_000_000_002));

    expect(product).not.toBeNull();
    expect(rig.clock.slept).toEqual([1_000, 2_000]);
    expect(rig.server.calls).toBe(3);
  });

  it('HTTP 429 com Retry-After: respeita o prazo que a Shopify mandou', async () => {
    const rig = makeFake();
    rig.server.faults.push({ kind: 'http', status: 429, headers: { 'retry-after': '3' } });
    await rig.reader.product(productGid(8_100_000_000_003));
    expect(rig.clock.slept).toEqual([3_000]);
  });

  it('falha de rede: tenta de novo', async () => {
    const rig = makeFake();
    rig.server.faults.push({ kind: 'network' });
    await expect(rig.reader.product(productGid(8_100_000_000_004))).resolves.not.toBeNull();
    expect(rig.server.calls).toBe(2);
  });

  it('página HTML no lugar de JSON (manutenção, proxy) é transitória', async () => {
    const rig = makeFake();
    rig.server.faults.push({ kind: 'html' });
    await expect(rig.reader.product(productGid(8_100_000_000_005))).resolves.not.toBeNull();
    expect(rig.server.calls).toBe(2);
  });

  it('esgotadas as tentativas, lança o erro com o código estável e marca como transitório', async () => {
    const rig = makeFake({ reader: { maxAttempts: 3 } });
    rig.server.faults.push(
      { kind: 'http', status: 500 },
      { kind: 'http', status: 502 },
      { kind: 'http', status: 503 },
    );
    const error = await rig.reader.product(productGid(8_100_000_000_006)).catch((e: unknown) => e);

    expect(error).toBeInstanceOf(ShopifyError);
    expect(error).toMatchObject({ code: 'shopify.server_error', retryable: true });
    expect(rig.server.calls).toBe(3);
  });

  it.each([
    [401, 'shopify.unauthorized'],
    [403, 'shopify.forbidden'],
    [404, 'shopify.not_found'],
    [402, 'shopify.shop_unavailable'],
    [423, 'shopify.shop_locked'],
  ])('HTTP %i não é tentado de novo: pare e avise (%s)', async (status, code) => {
    const rig = makeFake();
    rig.server.faults.push({ kind: 'http', status });
    const error = await rig.reader.product(productGid(8_100_000_000_007)).catch((e: unknown) => e);

    expect(error).toMatchObject({ code, retryable: false });
    expect(rig.server.calls).toBe(1);
    expect(rig.clock.slept).toEqual([]);
  });

  it('token errado: 401, sem tentar de novo, e o token não aparece em lugar nenhum', async () => {
    const rig = makeFake({ reader: { accessToken: 'shpat_token_errado_que_nao_pode_vazar' } });
    const error = await rig.reader.product(productGid(8_100_000_000_001)).catch((e: unknown) => e);

    expect(error).toMatchObject({ code: 'shopify.unauthorized' });
    expect(rig.server.stats.unauthorized).toBe(1);
    const everything = JSON.stringify([
      rig.log.entries,
      String(error),
      (error as ShopifyError).details,
    ]);
    expect(everything).not.toContain('shpat_token_errado_que_nao_pode_vazar');
  });

  it('erro de GraphQL (consulta recusada) não é tentado de novo', async () => {
    const rig = makeFake();
    rig.server.faults.push({ kind: 'graphql-error', code: 'ACCESS_DENIED' });
    const error = await rig.reader.product(productGid(8_100_000_000_001)).catch((e: unknown) => e);
    expect(error).toMatchObject({ code: 'shopify.access_denied', retryable: false });
    expect(rig.server.calls).toBe(1);
  });

  it('erro interno da Shopify (INTERNAL_SERVER_ERROR) é transitório', async () => {
    const rig = makeFake();
    rig.server.faults.push({ kind: 'graphql-error', code: 'INTERNAL_SERVER_ERROR' });
    await expect(rig.reader.product(productGid(8_100_000_000_001))).resolves.not.toBeNull();
  });

  it('sinal de cancelamento interrompe a leitura', async () => {
    const rig = makeFake();
    const controller = new AbortController();
    controller.abort(new Error('cancelado'));
    await expect(collect(rig.reader.products({ signal: controller.signal }))).rejects.toThrow(
      'cancelado',
    );
    expect(rig.server.calls).toBe(0);
  });
});

describe('resposta fora do contrato (INV-004, INV-005)', () => {
  it('status desconhecido: a leitura falha inteira em vez de adivinhar', async () => {
    const rig = makeFake();
    rig.server.faults.push({
      kind: 'tamper',
      patch: (data) => {
        const nodes = (data.products as { nodes: { status: string }[] }).nodes;
        nodes[3]!.status = 'UNLISTED';
      },
    });
    const error = await collect(rig.reader.products()).catch((e: unknown) => e);

    expect(error).toMatchObject({ code: 'shopify.bad_response', retryable: false });
    expect((error as Error).message).toContain('products.nodes.3.status');
  });

  it('preço com mais de duas casas não vira dinheiro inventado', async () => {
    const rig = makeFake();
    rig.server.store.update(8_100_000_000_001, {
      variants: [{ ...buildFixtureProducts()[0]!.variants[0]!, price: '12.345' }],
    });
    await expect(rig.reader.product(productGid(8_100_000_000_001))).rejects.toThrow(
      /valor em dólares inválido/,
    );
  });

  it('GID inválido na entrada é recusado antes de sair do processo', async () => {
    const rig = makeFake();
    await expect(rig.reader.product('gid://shopify/Order/1')).rejects.toBeInstanceOf(
      ValidationError,
    );
    await expect(rig.reader.productOfInventoryItem('1; DROP')).rejects.toBeInstanceOf(
      ValidationError,
    );
    expect(rig.server.calls).toBe(0);
  });
});

describe('produto e estoque', () => {
  it('produto que a loja não conhece devolve null', async () => {
    const rig = makeFake();
    await expect(rig.reader.product('gid://shopify/Product/1')).resolves.toBeNull();
  });

  it('acha o produto dono de um item de estoque', async () => {
    const rig = makeFake();
    const product = await rig.reader.product(productGid(8_100_000_000_009));
    const item = product!.variants[0]!.inventoryItemGid;
    await expect(rig.reader.productOfInventoryItem(item)).resolves.toBe(product!.gid);
    await expect(
      rig.reader.productOfInventoryItem('gid://shopify/InventoryItem/1'),
    ).resolves.toBeNull();
  });

  it('lista as assinaturas de webhook do app', async () => {
    const rig = makeFake();
    const subs = await rig.reader.webhookSubscriptions();
    expect(subs.map((s) => s.topic).sort()).toEqual([
      'CHECKOUTS_CREATE',
      'CHECKOUTS_UPDATE',
      'CUSTOMERS_CREATE',
      'FULFILLMENTS_CREATE',
      'FULFILLMENTS_UPDATE',
      'INVENTORY_LEVELS_UPDATE',
      'ORDERS_CANCELLED',
      'ORDERS_PAID',
      'PRODUCTS_CREATE',
      'PRODUCTS_UPDATE',
      'REFUNDS_CREATE',
    ]);
    expect(subs.every((s) => s.callbackUrl?.startsWith('https://'))).toBe(true);
  });
});

describe('quem somos (shop)', () => {
  it('loja certa, em dólar, com escopos só de leitura', async () => {
    const rig = makeFake();
    const info = await rig.reader.shop();
    expect(info).toMatchObject({
      domain: FAKE_SHOP_DOMAIN,
      currencyCode: 'USD',
      timeZone: 'America/Denver',
    });
    expect(info.scopes).toEqual(['read_inventory', 'read_orders', 'read_products', 'read_themes']);
  });

  it('INV-001: token com qualquer escopo de escrita é recusado', async () => {
    const rig = makeFake();
    rig.server.store.scopes = ['read_products', 'read_inventory', 'write_products'];
    const error = await rig.reader.shop().catch((e: unknown) => e);
    expect(error).toMatchObject({ code: 'shopify.token_can_write' });
    expect((error as Error).message).toContain('write_products');
  });

  it('INV-010: loja que não é em dólar para tudo', async () => {
    const rig = makeFake();
    rig.server.store.shop.currencyCode = 'BRL';
    await expect(rig.reader.shop()).rejects.toMatchObject({ code: 'shopify.currency_mismatch' });
  });

  it('loja diferente da configurada para tudo', async () => {
    const rig = makeFake();
    rig.server.store.shop.myshopifyDomain = 'outra-loja.myshopify.com';
    await expect(rig.reader.shop()).rejects.toMatchObject({ code: 'shopify.shop_mismatch' });
  });

  it('falta de escopo de leitura é dito com o nome do escopo', async () => {
    const rig = makeFake();
    rig.server.store.scopes = ['read_products'];
    const error = await rig.reader.shop().catch((e: unknown) => e);
    expect(error).toMatchObject({ code: 'shopify.scope_missing' });
    expect((error as Error).message).toContain('read_inventory');
  });
});

describe('configuração do leitor (INV-007, INV-008)', () => {
  const base = { accessToken: FAKE_ACCESS_TOKEN };

  it('só aceita <loja>.myshopify.com: o token não pode ir para outro host', () => {
    for (const shopDomain of [
      'evil.example.com',
      'homefy.myshopify.com.evil.com',
      'https://homefy.myshopify.com',
      'homefy.myshopify.com/x',
      '',
    ]) {
      expect(() => createShopifyReader({ ...base, shopDomain })).toThrow(ValidationError);
    }
    expect(() =>
      createShopifyReader({ ...base, shopDomain: 'homefy.myshopify.com' }),
    ).not.toThrow();
  });

  it('a versão da API é a fixada: qualquer outra é recusada', () => {
    expect(SHOPIFY_API_VERSION).toBe('2026-10');
    expect(() =>
      createShopifyReader({ ...base, shopDomain: 'homefy.myshopify.com', apiVersion: '2026-07' }),
    ).toThrow(/fixada em 2026-10/);
  });

  it('as chamadas vão para /admin/api/2026-10/graphql.json da loja configurada', async () => {
    const seen: string[] = [];
    const guarded = guardedFetch({
      shopDomain: 'homefy.myshopify.com',
      apiVersion: SHOPIFY_API_VERSION,
      timeoutMs: 5_000,
      base: ((url: string, init: RequestInit) => {
        seen.push(url);
        expect(init.redirect).toBe('error');
        expect(init.signal).toBeInstanceOf(AbortSignal);
        return Promise.resolve(new Response('{}'));
      }) as typeof fetch,
    });

    await guarded('https://homefy.myshopify.com/admin/api/2026-10/graphql.json', {
      method: 'POST',
    });
    expect(seen).toEqual(['https://homefy.myshopify.com/admin/api/2026-10/graphql.json']);

    for (const url of [
      'http://homefy.myshopify.com/admin/api/2026-10/graphql.json',
      'https://evil.example.com/admin/api/2026-10/graphql.json',
      'https://homefy.myshopify.com/admin/api/2025-01/graphql.json',
      'https://homefy.myshopify.com/admin/api/2026-10/graphql.json?x=1',
      'https://homefy.myshopify.com:8443/admin/api/2026-10/graphql.json',
      'https://user:pw@homefy.myshopify.com/admin/api/2026-10/graphql.json',
    ]) {
      await expect(guarded(url, { method: 'POST' })).rejects.toMatchObject({
        code: 'shopify.bad_destination',
      });
    }
    expect(seen).toHaveLength(1);
  });

  it('o token vai no cabeçalho da Shopify e em nenhum registro do leitor', async () => {
    const rig = makeFake();
    await rig.reader.product(productGid(8_100_000_000_001));
    expect(JSON.stringify(rig.log.entries)).not.toContain(FAKE_ACCESS_TOKEN);
    expect(rig.server.requests.every((r) => r.authorized)).toBe(true);
  });
});

describe('erros do conector', () => {
  it('ShopifyCostExceededError leva o custo pedido e o teto', () => {
    const error = new ShopifyCostExceededError(1252, 1000);
    expect(error).toMatchObject({
      code: 'shopify.cost_exceeded',
      requestedCost: 1252,
      maxCost: 1000,
    });
  });
});
