/**
 * Leitor da Shopify sobre o `@shopify/admin-api-client` (ADR-010). Faz o que o cliente da Shopify não faz:
 *  - respeita o limite por CUSTO (`budget.ts`): espera o saldo cobrir a próxima consulta e refaz o que voltar `THROTTLED`;
 *  - encolhe a página quando a Shopify diz que a consulta passou do teto (`MAX_COST_EXCEEDED`);
 *  - classifica cada falha como "vale tentar de novo" ou "pare e avise", com espera exponencial;
 *  - valida TODA resposta com zod antes de qualquer outro código tocar nela (INV-004, INV-005).
 *
 * É só leitura: o token que este módulo recebe é o de LEITURA, e `shop()` recusa um token com qualquer escopo de escrita
 * (INV-001). O transporte é injetável: o modo `fake` usa o mesmo leitor, com a mesma lógica de custo e de tentativas,
 * sobre uma "Shopify" em memória.
 */
import type { z } from 'zod';
import { ValidationError } from '@homefy/core';
import { noopLogger, type Logger } from '../../lib/logger';
import { ShopifyCaller } from './caller';
import { type Sleep, type ThrottleStatus } from './budget';
import { ShopifyCostExceededError, ShopifyError } from './errors';
import { normalizeProduct } from './normalize';
import {
  estimateProductCost,
  estimateProductsPageCost,
  PRODUCT_BY_ID,
  PRODUCT_IDS_BY_TAG,
  PRODUCT_OF_INVENTORY_ITEM,
  PRODUCT_VARIANTS_PAGE,
  PRODUCTS_PAGE,
  SHOP_AND_SCOPES,
  WEBHOOK_SUBSCRIPTIONS,
} from './queries';
import type {
  CatalogProduct,
  ReaderCallOptions,
  ShopifyReader,
  ShopInfo,
  WebhookSubscriptionInfo,
} from './reader';
import {
  ProductByIdSchema,
  ProductIdsByTagSchema,
  ProductOfInventoryItemSchema,
  ProductsPageSchema,
  ProductVariantsPageSchema,
  ShopAndScopesSchema,
  WebhookSubscriptionsSchema,
  type VariantNode,
} from './schema';
import type { ShopifyTokenProvider } from './token';
import { type FetchApi } from './transport';

export interface ShopifyReaderOptions {
  /** `<loja>.myshopify.com`. */
  shopDomain: string;
  /** Token FIXO de LEITURA. Nunca vai ao log. Um de `accessToken` ou `tokens` é obrigatório. */
  accessToken?: string;
  /** O provedor do token de LEITURA (ADR-058): fixo ou por client credentials. */
  tokens?: ShopifyTokenProvider;
  /** Tem de ser a versão fixada. Existe só para a configuração e os testes provarem que a conferência funciona. */
  apiVersion?: string;
  mode?: 'fake' | 'real';
  /** Troca o transporte (modo `fake` e testes). Sem isto, só o `https` da loja configurada é alcançável. */
  fetch?: FetchApi;
  /** Produtos por página. Padrão: 25 (com 10 variantes cabe nos 1.000 pontos por consulta; ver `queries.ts`). */
  pageSize?: number;
  /** Variantes trazidas junto de cada produto; as demais vêm em consultas seguintes. Padrão: 10. */
  variantsFirst?: number;
  /** Variantes por página nas consultas seguintes. Padrão: 50. */
  variantsPageSize?: number;
  /** Tentativas por consulta (a primeira conta). Padrão: 5. */
  maxAttempts?: number;
  /** Prazo de cada chamada HTTP, em ms. Padrão: 30.000. */
  timeoutMs?: number;
  /** Espera inicial entre tentativas, em ms (dobra a cada tentativa). Padrão: 1.000. */
  backoffMs?: number;
  maxBackoffMs?: number;
  sleep?: Sleep;
  now?: () => number;
  /** O balde que se supõe até a primeira resposta (que informa o verdadeiro). Padrão: o dos planos Standard. */
  initialBucket?: ThrottleStatus;
  logger?: Logger;
}

const GID_PRODUCT = /^gid:\/\/shopify\/Product\/\d+$/;
/** Só letras, números e hífen: a etiqueta entra numa expressão de busca e não pode carregar sintaxe dela. */
const TAG_SAFE = /^[a-z0-9-]{1,100}$/;
const GID_INVENTORY_ITEM = /^gid:\/\/shopify\/InventoryItem\/\d+$/;
/** Teto de segurança de páginas: protege de uma paginação que nunca termina. */
const MAX_PAGES = 5_000;
const MAX_VARIANT_PAGES = 100;

export function createShopifyReader(options: ShopifyReaderOptions): ShopifyReader {
  return new HttpShopifyReader(options);
}

class HttpShopifyReader implements ShopifyReader {
  readonly mode: 'fake' | 'real';
  readonly #shopDomain: string;
  readonly #caller: ShopifyCaller;
  readonly #log: Logger;
  readonly #pageSize: number;
  readonly #variantsFirst: number;
  readonly #variantsPageSize: number;

  constructor(options: ShopifyReaderOptions) {
    this.mode = options.mode ?? 'real';
    this.#shopDomain = options.shopDomain;
    this.#log = options.logger ?? noopLogger;
    this.#pageSize = options.pageSize ?? 25;
    this.#variantsFirst = options.variantsFirst ?? 10;
    this.#variantsPageSize = options.variantsPageSize ?? 50;
    this.#caller = new ShopifyCaller({
      shopDomain: options.shopDomain,
      ...(options.accessToken === undefined ? {} : { accessToken: options.accessToken }),
      ...(options.tokens === undefined ? {} : { tokens: options.tokens }),
      ...(options.apiVersion === undefined ? {} : { apiVersion: options.apiVersion }),
      ...(options.fetch === undefined ? {} : { fetch: options.fetch }),
      ...(options.maxAttempts === undefined ? {} : { maxAttempts: options.maxAttempts }),
      ...(options.timeoutMs === undefined ? {} : { timeoutMs: options.timeoutMs }),
      ...(options.backoffMs === undefined ? {} : { backoffMs: options.backoffMs }),
      ...(options.maxBackoffMs === undefined ? {} : { maxBackoffMs: options.maxBackoffMs }),
      ...(options.sleep === undefined ? {} : { sleep: options.sleep }),
      ...(options.now === undefined ? {} : { now: options.now }),
      ...(options.initialBucket === undefined ? {} : { initialBucket: options.initialBucket }),
      ...(options.logger === undefined ? {} : { logger: options.logger }),
    });
  }

  // --- API pública -------------------------------------------------------------------------------

  async shop(options: ReaderCallOptions = {}): Promise<ShopInfo> {
    const data = await this.#call('shop', SHOP_AND_SCOPES, {}, ShopAndScopesSchema, 3, options);
    const scopes = data.currentAppInstallation.accessScopes.map((s) => s.handle);
    const info: ShopInfo = {
      name: data.shop.name,
      domain: data.shop.myshopifyDomain,
      currencyCode: data.shop.currencyCode,
      timeZone: data.shop.ianaTimezone,
      scopes,
    };

    // INV-001: este processo é só de leitura. Um token que escreve é um defeito de configuração, e o sincronizador
    // para em vez de seguir com um poder que ninguém decidiu dar a ele.
    const writeScopes = scopes.filter((s) => /^(unauthenticated_)?write_/.test(s));
    if (writeScopes.length > 0) {
      throw new ShopifyError(
        'token_can_write',
        `o token de LEITURA tem escopo de escrita (${writeScopes.join(', ')}). ` +
          'Use um app da Shopify só de leitura para o Alfred que sincroniza (INV-001)',
        { details: { scopes: writeScopes.slice(0, 10) } },
      );
    }
    if (info.domain !== this.#shopDomain) {
      throw new ShopifyError(
        'shop_mismatch',
        'a loja que respondeu não é a configurada em SHOPIFY_SHOP_DOMAIN',
      );
    }
    // INV-010: todo dinheiro do sistema é centavo de USD. Outra moeda faria cada preço mentir.
    if (info.currencyCode !== 'USD') {
      throw new ShopifyError(
        'currency_mismatch',
        `a moeda da loja é ${info.currencyCode}; o Alfred só opera em USD (INV-010)`,
      );
    }
    for (const needed of ['read_products', 'read_inventory']) {
      if (!scopes.includes(needed)) {
        throw new ShopifyError(
          'scope_missing',
          `falta o escopo ${needed} no app da Shopify (IMPLEMENTATION.md §1.2)`,
        );
      }
    }
    return info;
  }

  async *products(
    options: ReaderCallOptions = {},
  ): AsyncGenerator<CatalogProduct, void, undefined> {
    let first = this.#pageSize;
    let after: string | null = null;
    const seenCursors = new Set<string>();
    const seenProducts = new Set<string>();

    for (let page = 1; page <= MAX_PAGES; page += 1) {
      let result: z.infer<typeof ProductsPageSchema>;
      try {
        result = await this.#call(
          'products',
          PRODUCTS_PAGE,
          { first, after, variantsFirst: this.#variantsFirst },
          ProductsPageSchema,
          estimateProductsPageCost(first, this.#variantsFirst),
          options,
        );
      } catch (error) {
        if (error instanceof ShopifyCostExceededError && first > 1) {
          const smaller = Math.max(1, Math.floor(first / 2));
          this.#log.warn(
            { de: first, para: smaller, custo: error.requestedCost, teto: error.maxCost },
            'a Shopify recusou a página por custo; reduzindo o tamanho da página',
          );
          first = smaller;
          page -= 1; // a página recusada não conta
          continue;
        }
        throw error;
      }

      for (const node of result.products.nodes) {
        if (seenProducts.has(node.id)) {
          throw new ShopifyError('bad_response', 'a paginação devolveu o mesmo produto duas vezes');
        }
        seenProducts.add(node.id);
        const more = node.variants.pageInfo.hasNextPage
          ? await this.#moreVariants(node.id, node.variants.pageInfo.endCursor, options)
          : [];
        yield normalizeProduct(node, more);
      }

      const { hasNextPage, endCursor } = result.products.pageInfo;
      if (!hasNextPage) return;
      if (endCursor === null || seenCursors.has(endCursor)) {
        throw new ShopifyError(
          'bad_response',
          'a paginação não avança (cursor ausente ou repetido)',
        );
      }
      seenCursors.add(endCursor);
      after = endCursor;
    }
    throw new ShopifyError('bad_response', `o catálogo passou de ${MAX_PAGES} páginas: abortado`);
  }

  async product(gid: string, options: ReaderCallOptions = {}): Promise<CatalogProduct | null> {
    if (!GID_PRODUCT.test(gid)) {
      throw new ValidationError('shopify.bad_gid', 'GID de produto inválido');
    }
    const data = await this.#call(
      'product',
      PRODUCT_BY_ID,
      { id: gid, variantsFirst: this.#variantsFirst },
      ProductByIdSchema,
      estimateProductCost(this.#variantsFirst),
      options,
    );
    if (data.product === null) return null;
    const more = data.product.variants.pageInfo.hasNextPage
      ? await this.#moreVariants(gid, data.product.variants.pageInfo.endCursor, options)
      : [];
    return normalizeProduct(data.product, more);
  }

  async productGidsByTag(tag: string, options: ReaderCallOptions = {}): Promise<string[]> {
    if (!TAG_SAFE.test(tag)) {
      throw new ValidationError('shopify.bad_tag', 'etiqueta de busca inválida');
    }
    const data = await this.#call(
      'productsByTag',
      PRODUCT_IDS_BY_TAG,
      { query: `tag:${tag}`, first: 5 },
      ProductIdsByTagSchema,
      // Conexão: 2 + 5 itens × 1.
      7,
      options,
    );
    // A busca é aproximada (prefixos, análise de texto): só vale quem tem a etiqueta EXATA.
    return data.products.nodes.filter((n) => n.tags.includes(tag)).map((n) => n.id);
  }

  async productOfInventoryItem(
    gid: string,
    options: ReaderCallOptions = {},
  ): Promise<string | null> {
    if (!GID_INVENTORY_ITEM.test(gid)) {
      throw new ValidationError('shopify.bad_gid', 'GID de item de estoque inválido');
    }
    const data = await this.#call(
      'inventoryItem',
      PRODUCT_OF_INVENTORY_ITEM,
      { id: gid },
      ProductOfInventoryItemSchema,
      4,
      options,
    );
    return data.inventoryItem?.variant.product.id ?? null;
  }

  async webhookSubscriptions(options: ReaderCallOptions = {}): Promise<WebhookSubscriptionInfo[]> {
    const data = await this.#call(
      'webhookSubscriptions',
      WEBHOOK_SUBSCRIPTIONS,
      { first: 50 },
      WebhookSubscriptionsSchema,
      52,
      options,
    );
    return data.webhookSubscriptions.nodes.map((n) => ({
      id: n.id,
      topic: n.topic,
      callbackUrl: n.endpoint.callbackUrl ?? null,
    }));
  }

  // --- Internos ----------------------------------------------------------------------------------

  /** Variantes além da primeira fatia do produto. */
  async #moreVariants(
    productGid: string,
    cursor: string | null,
    options: ReaderCallOptions,
  ): Promise<VariantNode[]> {
    const out: VariantNode[] = [];
    let after: string | null = cursor;
    for (let page = 1; page <= MAX_VARIANT_PAGES; page += 1) {
      if (after === null) {
        throw new ShopifyError('bad_response', 'a paginação de variantes não tem cursor');
      }
      const data = await this.#call(
        'productVariants',
        PRODUCT_VARIANTS_PAGE,
        { id: productGid, first: this.#variantsPageSize, after },
        ProductVariantsPageSchema,
        3 + this.#variantsPageSize * 2,
        options,
      );
      if (data.product === null) {
        throw new ShopifyError('bad_response', 'o produto sumiu no meio da leitura das variantes');
      }
      out.push(...data.product.variants.nodes);
      if (!data.product.variants.pageInfo.hasNextPage) return out;
      after = data.product.variants.pageInfo.endCursor;
    }
    throw new ShopifyError('bad_response', 'variantes demais para um produto: abortado');
  }

  /** Executa uma consulta com controle de custo e tentativas; devolve os dados JÁ validados pelo schema. */
  #call<S extends z.ZodType>(
    name: string,
    query: string,
    variables: Record<string, unknown>,
    schema: S,
    estimatedCost: number,
    options: ReaderCallOptions,
  ): Promise<z.infer<S>> {
    return this.#caller.call(name, query, variables, schema, estimatedCost, options);
  }
}
