/**
 * A porta de LEITURA da Shopify (IMPLEMENTATION.md §10.2): o que o resto da Alfred enxerga. Há duas implementações com
 * a mesma interface, a real (`client.ts`) e a falsa (`fake/`), escolhidas por `CONNECTORS_MODE` (INV-013). Nada aqui
 * escreve na loja; quem escreve é o executor, com outro token, em outro processo (INV-001).
 */
import type { ShopifyProductStatus } from './schema';

export interface ShopInfo {
  name: string;
  /** `<loja>.myshopify.com`. */
  domain: string;
  currencyCode: string;
  /** Fuso IANA da loja (ex.: `America/Denver`). */
  timeZone: string;
  /** Escopos concedidos ao token. O leitor recusa um token com qualquer `write_*`. */
  scopes: readonly string[];
}

export interface CatalogVariant {
  gid: string;
  sku: string | null;
  title: string;
  /** Centavos de USD (INV-010). */
  priceCents: number;
  inventoryQuantity: number | null;
  inventoryItemGid: string;
}

/** O produto como o Alfred o enxerga: normalizado, pronto para o espelho e para o snapshot. */
export interface CatalogProduct {
  gid: string;
  handle: string;
  title: string;
  status: ShopifyProductStatus;
  productType: string | null;
  vendor: string | null;
  tags: readonly string[];
  seoTitle: string | null;
  seoDescription: string | null;
  /** `description` (texto puro) não vazio. */
  hasText: boolean;
  /** `descriptionHtml` não vazio. É a pendência que o Pipeline mostra ("sem HTML"). */
  hasHtml: boolean;
  mediaCount: number;
  /** O menor preço entre as variantes (o "a partir de" da vitrine); `null` sem variantes. */
  priceCents: number | null;
  createdAt: string;
  updatedAt: string;
  variants: readonly CatalogVariant[];
  /** SHA-256 do conteúdo normalizado: igual ⇒ nada mudou. */
  contentHash: string;
  /** O conteúdo completo, só para o snapshot (base de toda reversão, M3). Não vai para a tabela `products`. */
  snapshot: ProductSnapshotPayload;
}

export interface ProductSnapshotPayload {
  gid: string;
  handle: string;
  title: string;
  status: ShopifyProductStatus;
  productType: string | null;
  vendor: string | null;
  tags: readonly string[];
  seo: { title: string | null; description: string | null };
  description: string;
  descriptionHtml: string;
  mediaCount: number;
  variants: readonly CatalogVariant[];
}

export interface WebhookSubscriptionInfo {
  id: string;
  /** Em GraphQL (`PRODUCTS_UPDATE`). */
  topic: string;
  /** `null` se o destino não é HTTP. */
  callbackUrl: string | null;
}

export interface ReaderCallOptions {
  signal?: AbortSignal;
}

export interface ShopifyReader {
  readonly mode: 'fake' | 'real';
  /** Confere a loja, a moeda e os escopos. Lança se o token puder escrever ou a loja não for em dólar. */
  shop(options?: ReaderCallOptions): Promise<ShopInfo>;
  /** O catálogo inteiro, página a página. Só vale como "o catálogo inteiro" se a iteração terminar sem erro. */
  products(options?: ReaderCallOptions): AsyncGenerator<CatalogProduct, void, undefined>;
  /** Um produto, ou `null` se a Shopify não o conhece (apagado). */
  product(gid: string, options?: ReaderCallOptions): Promise<CatalogProduct | null>;
  /**
   * Os GIDs dos produtos que têm EXATAMENTE esta etiqueta (ADR-059): o executor pergunta antes de criar um rascunho, para não
   * criar dois. No máximo alguns; mais de um é um estado que o chamador recusa.
   */
  productGidsByTag(tag: string, options?: ReaderCallOptions): Promise<string[]>;
  /** O produto dono de um item de estoque, ou `null`. */
  productOfInventoryItem(gid: string, options?: ReaderCallOptions): Promise<string | null>;
  /** Assinaturas de webhook ativas do app. */
  webhookSubscriptions(options?: ReaderCallOptions): Promise<WebhookSubscriptionInfo[]>;
}
