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
import { createAdminApiClient, type ClientResponse } from '@shopify/admin-api-client';
import type { z } from 'zod';
import { ValidationError } from '@homefy/core';
import { noopLogger, type Logger } from '../../lib/logger';
import { CostBudget, realSleep, type Sleep, type ThrottleStatus } from './budget';
import { ShopifyCostExceededError, ShopifyError } from './errors';
import { normalizeProduct } from './normalize';
import {
  estimateProductCost,
  estimateProductsPageCost,
  PRODUCT_BY_ID,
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
  CostExtensionsSchema,
  ProductByIdSchema,
  ProductOfInventoryItemSchema,
  ProductsPageSchema,
  ProductVariantsPageSchema,
  ShopAndScopesSchema,
  WebhookSubscriptionsSchema,
  type VariantNode,
} from './schema';
import { guardedFetch, type FetchApi } from './transport';
import { SHOP_DOMAIN_PATTERN, SHOPIFY_API_VERSION } from './version';

export interface ShopifyReaderOptions {
  /** `<loja>.myshopify.com`. */
  shopDomain: string;
  /** Token de LEITURA. Nunca vai ao log. */
  accessToken: string;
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
const GID_INVENTORY_ITEM = /^gid:\/\/shopify\/InventoryItem\/\d+$/;
/** Teto de segurança de páginas: protege de uma paginação que nunca termina. */
const MAX_PAGES = 5_000;
const MAX_VARIANT_PAGES = 100;

interface Classified {
  error: ShopifyError;
  /** Espera antes da próxima tentativa; `undefined` = a espera exponencial padrão. */
  waitMs?: number;
}

export function createShopifyReader(options: ShopifyReaderOptions): ShopifyReader {
  return new HttpShopifyReader(options);
}

class HttpShopifyReader implements ShopifyReader {
  readonly mode: 'fake' | 'real';
  readonly #shopDomain: string;
  readonly #client: ReturnType<typeof createAdminApiClient>;
  readonly #budget: CostBudget;
  readonly #log: Logger;
  readonly #sleep: Sleep;
  readonly #pageSize: number;
  readonly #variantsFirst: number;
  readonly #variantsPageSize: number;
  readonly #maxAttempts: number;
  readonly #backoffMs: number;
  readonly #maxBackoffMs: number;

  constructor(options: ShopifyReaderOptions) {
    if (!SHOP_DOMAIN_PATTERN.test(options.shopDomain)) {
      throw new ValidationError(
        'shopify.bad_shop_domain',
        'SHOPIFY_SHOP_DOMAIN deve ser <loja>.myshopify.com (o token só pode ir para o domínio da loja)',
      );
    }
    const apiVersion = options.apiVersion ?? SHOPIFY_API_VERSION;
    if (apiVersion !== SHOPIFY_API_VERSION) {
      throw new ValidationError(
        'shopify.version_mismatch',
        `a versão da API é fixada em ${SHOPIFY_API_VERSION} (ADR-010); recebi outra`,
      );
    }
    this.mode = options.mode ?? 'real';
    this.#shopDomain = options.shopDomain;
    this.#log = options.logger ?? noopLogger;
    this.#sleep = options.sleep ?? realSleep;
    this.#pageSize = options.pageSize ?? 25;
    this.#variantsFirst = options.variantsFirst ?? 10;
    this.#variantsPageSize = options.variantsPageSize ?? 50;
    this.#maxAttempts = options.maxAttempts ?? 5;
    this.#backoffMs = options.backoffMs ?? 1_000;
    this.#maxBackoffMs = options.maxBackoffMs ?? 30_000;
    this.#budget = new CostBudget({
      ...(options.now === undefined ? {} : { now: options.now }),
      ...(options.initialBucket === undefined ? {} : { initial: options.initialBucket }),
      sleep: this.#sleep,
    });

    const transport =
      options.fetch ??
      guardedFetch({
        shopDomain: options.shopDomain,
        apiVersion,
        timeoutMs: options.timeoutMs ?? 30_000,
      });
    this.#client = createAdminApiClient({
      storeDomain: options.shopDomain,
      apiVersion,
      accessToken: options.accessToken,
      userAgentPrefix: 'homefy-alfred',
      retries: 0, // as tentativas são nossas: o cliente da Shopify não conhece o custo
      customFetchApi: transport,
      logger: (entry) => {
        if (entry.type === 'Unsupported_Api_Version') {
          this.#log.warn(
            { versao: apiVersion },
            'a Shopify marcou a versão da API como fora da janela de suporte: planejar a atualização (INV-007)',
          );
        } else if (entry.type === 'HTTP-Response-GraphQL-Deprecation-Notice') {
          this.#log.warn({}, 'a Shopify avisou que algo desta consulta está descontinuado');
        }
      },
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
  async #call<S extends z.ZodType>(
    name: string,
    query: string,
    variables: Record<string, unknown>,
    schema: S,
    estimatedCost: number,
    options: ReaderCallOptions,
  ): Promise<z.infer<S>> {
    const { signal } = options;
    for (let attempt = 1; ; attempt += 1) {
      signal?.throwIfAborted();
      await this.#budget.reserve(estimatedCost, signal);

      const response = await this.#client.request<unknown>(query, {
        variables,
        ...(signal === undefined ? {} : { signal }),
      });

      const cost = CostExtensionsSchema.safeParse(response.extensions);
      if (cost.success) {
        this.#budget.observe(cost.data.cost.throttleStatus);
        this.#log.debug(
          {
            consulta: name,
            custoPedido: cost.data.cost.requestedQueryCost,
            custoReal: cost.data.cost.actualQueryCost,
            saldo: cost.data.cost.throttleStatus.currentlyAvailable,
          },
          'consulta à Shopify',
        );
      }

      const failure = response.errors ? this.#classify(name, response) : null;
      if (failure === null) {
        const parsed = schema.safeParse(response.data);
        if (parsed.success) return parsed.data;
        const issues = parsed.error.issues
          .slice(0, 3)
          .map((i) => `${i.path.join('.') || '(raiz)'}: ${i.message}`);
        throw new ShopifyError(
          'bad_response',
          `a resposta da consulta ${name} não bate com o contrato: ${issues.join('; ')}`,
          { details: { query: name, issues } },
        );
      }

      if (!failure.error.retryable || attempt >= this.#maxAttempts) throw failure.error;
      const wait =
        failure.waitMs ?? Math.min(this.#maxBackoffMs, this.#backoffMs * 2 ** (attempt - 1));
      this.#log.warn(
        {
          consulta: name,
          tentativa: attempt,
          de: this.#maxAttempts,
          esperaMs: wait,
          codigo: failure.error.code,
        },
        'falha transitória na Shopify; tentando de novo',
      );
      await this.#sleep(wait, signal);
    }
  }

  /** Transforma a resposta com erro do cliente num erro nosso, dizendo se vale tentar de novo e quanto esperar. */
  #classify(name: string, response: ClientResponse<unknown>): Classified {
    const errors = response.errors;
    if (!errors) throw new ShopifyError('bad_response', 'resposta sem dados e sem erros');
    const status = errors.networkStatusCode;
    const gql = errors.graphQLErrors ?? [];

    if (gql.length > 0) {
      const codes = gql.map((e) => e.extensions?.code).filter((c): c is string => c !== undefined);
      if (codes.includes('MAX_COST_EXCEEDED')) {
        const ext = gql.find((e) => e.extensions?.code === 'MAX_COST_EXCEEDED')?.extensions;
        const cost = typeof ext?.cost === 'number' ? ext.cost : null;
        const max = typeof ext?.maxCost === 'number' ? ext.maxCost : null;
        return { error: new ShopifyCostExceededError(cost, max) };
      }
      if (codes.includes('THROTTLED')) {
        // O saldo desta resposta já foi gravado em `observe`: a próxima reserva espera o balde encher, além da espera
        // exponencial.
        return {
          error: new ShopifyError('throttled', 'a Shopify limitou a taxa (THROTTLED)', {
            retryable: true,
          }),
        };
      }
      if (codes.includes('INTERNAL_SERVER_ERROR')) {
        return {
          error: new ShopifyError('server_error', 'erro interno da Shopify', { retryable: true }),
        };
      }
      if (codes.includes('ACCESS_DENIED')) {
        return {
          error: new ShopifyError(
            'access_denied',
            `a Shopify negou acesso na consulta ${name}: falta um escopo no app?`,
          ),
        };
      }
      // A mensagem vem da Shopify (dado externo): entra truncada e só como texto, nunca como instrução.
      const detail = (gql[0]?.message ?? '').replace(/\s+/g, ' ').slice(0, 200);
      return {
        error: new ShopifyError(
          'query_error',
          `a Shopify recusou a consulta ${name} (${codes.join(', ') || 'sem código'}): ${detail}`,
          { details: { query: name, codes } },
        ),
      };
    }

    if (status === undefined) {
      return {
        error: new ShopifyError('network', `falha de rede ao falar com a Shopify (${name})`, {
          retryable: true,
        }),
      };
    }
    if (status === 200) {
      // HTTP 200 sem erro de GraphQL e sem dados: página de manutenção ou proxy no caminho. Costuma passar sozinho.
      return {
        error: new ShopifyError(
          'unexpected_response',
          'a Shopify respondeu algo que não é a resposta esperada (manutenção ou proxy no caminho?)',
          { retryable: true, status },
        ),
      };
    }
    if (status === 429) {
      const seconds = Number(errors.response?.headers.get('retry-after'));
      return {
        error: new ShopifyError('rate_limited', 'a Shopify limitou a taxa (HTTP 429)', {
          retryable: true,
          status,
        }),
        ...(Number.isFinite(seconds) && seconds > 0
          ? { waitMs: Math.min(this.#maxBackoffMs, seconds * 1000) }
          : {}),
      };
    }
    if (status >= 500) {
      return {
        error: new ShopifyError('server_error', `erro ${status} da Shopify`, {
          retryable: true,
          status,
        }),
      };
    }
    const byStatus: Record<number, [string, string]> = {
      401: ['unauthorized', 'a Shopify recusou o token (inválido ou revogado)'],
      402: ['shop_unavailable', 'a loja está indisponível na Shopify (plano pendente ou pausado)'],
      403: ['forbidden', 'o token não tem permissão para esta consulta'],
      404: ['not_found', 'a Shopify não achou a loja ou a versão da API'],
      423: ['shop_locked', 'a loja está bloqueada na Shopify'],
    };
    const known = byStatus[status];
    return {
      error: new ShopifyError(
        known?.[0] ?? `http_${status}`,
        known?.[1] ?? `a Shopify respondeu HTTP ${status}`,
        { status },
      ),
    };
  }
}
