/**
 * A "loja" da Shopify FALSA: o estado em memória que as consultas leem. Os testes mexem nela diretamente (produto novo,
 * edição, estoque, remoção) para simular o que acontece na loja real, inclusive o que acontece SEM que um webhook chegue:
 * é assim que se prova que a reconciliação noturna pega o que o webhook perdeu.
 */
import { buildFixtureProducts, type FixtureProduct, type FixtureVariant } from './fixture';
import { WEBHOOK_SLUGS, WEBHOOK_TOPICS } from '../version';

export const FAKE_SHOP_DOMAIN = 'homefy-fixture.myshopify.com';
export const FAKE_ACCESS_TOKEN = 'shpat_fixture_read_token_not_a_secret';
/** O token do app de ESCRITA (Q-06: dois apps). Só o executor o usa (INV-001); na loja falsa é um valor de fixture. */
export const FAKE_WRITE_TOKEN = 'shpat_fixture_write_token_not_a_secret';

/**
 * Os dois apps do Dev Dashboard na loja falsa (ADR-058): Client ID e Client secret de fixture, que a troca
 * `POST /admin/oauth/access_token` aceita. Não são segredos: só existem na Shopify falsa (INV-013).
 */
export const FAKE_READ_CLIENT_ID = 'fixture-read-app-client-id-not-a-secret';
export const FAKE_READ_CLIENT_SECRET = 'fixture-read-app-client-secret-not-a-secret';
export const FAKE_WRITE_CLIENT_ID = 'fixture-write-app-client-id-not-a-secret';
export const FAKE_WRITE_CLIENT_SECRET = 'fixture-write-app-client-secret-not-a-secret';
/** A validade documentada do token da concessão: 24 h menos um segundo. */
export const FAKE_TOKEN_TTL_SECONDS = 86_399;

export const READ_ONLY_SCOPES: readonly string[] = [
  'read_inventory',
  'read_orders',
  'read_products',
  'read_themes',
];

/** O que o app de escrita tem: ler produtos e estoque e escrever PRODUTOS. Nada de tema, arquivo, pedido ou desconto. */
export const WRITE_APP_SCOPES: readonly string[] = [
  'read_inventory',
  'read_products',
  'write_products',
];

export const productGid = (numericId: number): string => `gid://shopify/Product/${numericId}`;
export const variantGid = (numericId: number): string =>
  `gid://shopify/ProductVariant/${numericId}`;
export const inventoryItemGid = (numericId: number): string =>
  `gid://shopify/InventoryItem/${numericId}`;

export interface FakeShopState {
  name: string;
  myshopifyDomain: string;
  currencyCode: string;
  ianaTimezone: string;
}

export interface FakeWebhookSubscription {
  id: string;
  topic: string;
  callbackUrl: string;
}

export interface CatalogCounts {
  total: number;
  active: number;
  draft: number;
  archived: number;
  withoutHtml: number;
  withoutText: number;
}

export class FakeShopifyStore {
  readonly shop: FakeShopState = {
    name: 'Homefy Fixture',
    myshopifyDomain: FAKE_SHOP_DOMAIN,
    currencyCode: 'USD',
    ianaTimezone: 'America/Denver',
  };
  /** Os escopos do token de LEITURA (os testes os alteram para provar que o leitor recusa um token que escreve). */
  scopes: string[] = [...READ_ONLY_SCOPES];
  /** Os escopos do token de ESCRITA. */
  writeScopes: string[] = [...WRITE_APP_SCOPES];
  webhooks: FakeWebhookSubscription[] = [];
  readonly #products = new Map<number, FixtureProduct>();

  constructor(products: readonly FixtureProduct[] = buildFixtureProducts()) {
    for (const p of products) this.#products.set(p.numericId, structuredClone(p));
    const base = 'https://alfred.example.test/webhooks/shopify';
    // Assina TODOS os tópicos fixados (M12: os sinais da loja entraram, ADR-055 §6): a loja de verdade também os assina.
    this.webhooks = WEBHOOK_SLUGS.map((slug, i) => ({
      id: `gid://shopify/WebhookSubscription/${9_000 + i}`,
      topic: WEBHOOK_TOPICS[slug].graphql,
      callbackUrl: `${base}/${slug}`,
    }));
  }

  /** Os produtos em ordem de ID (a ordem do `sortKey: ID`). */
  list(): FixtureProduct[] {
    return [...this.#products.values()].sort((a, b) => a.numericId - b.numericId);
  }

  get(numericId: number): FixtureProduct | undefined {
    return this.#products.get(numericId);
  }

  getByGid(gid: string): FixtureProduct | undefined {
    const match = /^gid:\/\/shopify\/Product\/(\d+)$/.exec(gid);
    return match ? this.#products.get(Number(match[1])) : undefined;
  }

  findByVariant(gid: string): { product: FixtureProduct; variant: FixtureVariant } | undefined {
    for (const product of this.#products.values()) {
      const variant = product.variants.find((v) => variantGid(v.numericId) === gid);
      if (variant) return { product, variant };
    }
    return undefined;
  }

  findByInventoryItem(
    gid: string,
  ): { product: FixtureProduct; variant: FixtureVariant } | undefined {
    for (const product of this.#products.values()) {
      const variant = product.variants.find(
        (v) => inventoryItemGid(v.inventoryItemNumericId) === gid,
      );
      if (variant) return { product, variant };
    }
    return undefined;
  }

  /** Acrescenta um produto (como se alguém o criasse no admin da loja). */
  add(product: FixtureProduct): void {
    this.#products.set(product.numericId, structuredClone(product));
  }

  /** Edita um produto e avança o `updatedAt` (a Shopify faz o mesmo em qualquer edição de conteúdo). */
  update(numericId: number, patch: Partial<FixtureProduct>, at = new Date()): FixtureProduct {
    const current = this.#products.get(numericId);
    if (!current) throw new Error(`produto ${numericId} não existe na loja falsa`);
    const next: FixtureProduct = {
      ...current,
      ...structuredClone(patch),
      updatedAt: at.toISOString(),
    };
    this.#products.set(numericId, next);
    return next;
  }

  /** Muda o estoque de um item. NÃO mexe no `updatedAt` do produto (na Shopify o estoque tem o próprio ciclo). */
  setInventory(inventoryItemNumericId: number, quantity: number): void {
    for (const product of this.#products.values()) {
      const variant = product.variants.find(
        (v) => v.inventoryItemNumericId === inventoryItemNumericId,
      );
      if (variant) {
        variant.inventoryQuantity = quantity;
        return;
      }
    }
    throw new Error(`item de estoque ${inventoryItemNumericId} não existe na loja falsa`);
  }

  remove(numericId: number): void {
    this.#products.delete(numericId);
  }

  /** Os números do catálogo, contados direto dos campos: a "verdade" contra a qual o espelho é conferido. */
  counts(): CatalogCounts {
    const all = this.list();
    return {
      total: all.length,
      active: all.filter((p) => p.status === 'ACTIVE').length,
      draft: all.filter((p) => p.status === 'DRAFT').length,
      archived: all.filter((p) => p.status === 'ARCHIVED').length,
      withoutHtml: all.filter((p) => p.descriptionHtml.trim() === '').length,
      withoutText: all.filter((p) => p.description.trim() === '').length,
    };
  }
}
