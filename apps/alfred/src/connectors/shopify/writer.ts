/**
 * O conector de ESCRITA da Shopify (T-302; ADR-036 pontos 6 e 8; INV-001). É o único código do repositório que fala com a loja
 * com o token de escrita, e só o `alfred-executor` o importa (regra de lint, `executors/**` e `main.executor.ts`).
 *
 * Faz UMA coisa: grava a descrição e o SEO de um produto (`productUpdate`). Não sabe apagar, criar, mexer em preço, estoque,
 * mídia, coleção, tema ou arquivo. Quem decide SE, QUANDO e O QUÊ gravar é a política e o executor; aqui só se grava, com
 * o mesmo cuidado do leitor (`caller.ts`): destino guardado, custo, tentativas, zod em toda resposta.
 *
 * Tentar de novo é seguro: gravar o mesmo conteúdo duas vezes dá o mesmo resultado (idempotente por construção).
 *
 * Os erros de NEGÓCIO da loja (`userErrors`: produto inexistente, HTML grande demais) não são falha de transporte: viram
 * `ShopifyError('user_errors')`, sem nova tentativa, com a mensagem truncada e só como texto (dado externo, INV-004).
 */
import { ValidationError } from '@homefy/core';
import { ShopifyCaller, type ShopifyCallerOptions } from './caller';
import { ShopifyError } from './errors';
import { PRODUCT_CONTENT_UPDATE, PRODUCT_CONTENT_UPDATE_COST } from './mutations';
import { SHOP_AND_SCOPES } from './queries';
import type { ReaderCallOptions, ShopInfo } from './reader';
import { ProductUpdateSchema, ShopAndScopesSchema } from './schema';

export interface ProductContentUpdate {
  /** `gid://shopify/Product/<n>`. */
  gid: string;
  /** O HTML FINAL, já sanitizado pelo executor. */
  descriptionHtml: string;
  /** Chave ausente = a loja mantém o que tem; `null` = limpa o campo. */
  seo?: { title?: string | null; description?: string | null };
}

export interface ProductUpdateResult {
  gid: string;
  /** O `updatedAt` que a loja informou depois de gravar. */
  updatedAt: string;
}

export interface ShopifyWriter {
  readonly mode: 'fake' | 'real';
  /**
   * Confere a loja, a moeda e os escopos do token de ESCRITA: precisa de `write_products` e de NENHUM outro escopo de
   * escrita (nem tema, nem arquivo, nem pedido). Lança se o token puder mais do que o X1 precisa (INV-001).
   */
  shop(options?: ReaderCallOptions): Promise<ShopInfo>;
  /** A única mutação: grava descrição e SEO. */
  updateProductContent(
    update: ProductContentUpdate,
    options?: ReaderCallOptions,
  ): Promise<ProductUpdateResult>;
}

export interface ShopifyWriterOptions extends ShopifyCallerOptions {
  mode?: 'fake' | 'real';
}

export function createShopifyWriter(options: ShopifyWriterOptions): ShopifyWriter {
  return new HttpShopifyWriter(options);
}

const GID_PRODUCT = /^gid:\/\/shopify\/Product\/\d+$/;
/** O único escopo de escrita que o X1 usa. */
const WRITE_SCOPE = 'write_products';
const isWriteScope = (scope: string): boolean => /^(unauthenticated_)?write_/.test(scope);

class HttpShopifyWriter implements ShopifyWriter {
  readonly mode: 'fake' | 'real';
  readonly #caller: ShopifyCaller;

  constructor(options: ShopifyWriterOptions) {
    this.mode = options.mode ?? 'real';
    const { mode: _mode, ...callerOptions } = options;
    this.#caller = new ShopifyCaller(callerOptions);
  }

  async shop(options: ReaderCallOptions = {}): Promise<ShopInfo> {
    const data = await this.#caller.call(
      'shop',
      SHOP_AND_SCOPES,
      {},
      ShopAndScopesSchema,
      3,
      options,
    );
    const scopes = data.currentAppInstallation.accessScopes.map((s) => s.handle);
    const info: ShopInfo = {
      name: data.shop.name,
      domain: data.shop.myshopifyDomain,
      currencyCode: data.shop.currencyCode,
      timeZone: data.shop.ianaTimezone,
      scopes,
    };
    if (info.domain !== this.#caller.shopDomain) {
      throw new ShopifyError(
        'shop_mismatch',
        'a loja que respondeu não é a configurada em SHOPIFY_SHOP_DOMAIN',
      );
    }
    if (info.currencyCode !== 'USD') {
      throw new ShopifyError(
        'currency_mismatch',
        `a moeda da loja é ${info.currencyCode}; o Alfred só opera em USD (INV-010)`,
      );
    }
    if (!scopes.includes(WRITE_SCOPE)) {
      throw new ShopifyError(
        'scope_missing',
        `falta o escopo ${WRITE_SCOPE} no app de escrita da Shopify (IMPLEMENTATION.md §1.2)`,
      );
    }
    // INV-001 e "nenhum arquivo de tema alterado": o token de escrita pode escrever PRODUTOS e nada além disso.
    const extra = scopes.filter((s) => isWriteScope(s) && s !== WRITE_SCOPE);
    if (extra.length > 0) {
      throw new ShopifyError(
        'token_too_powerful',
        `o token de ESCRITA tem escopos além do necessário (${extra.join(', ')}). ` +
          `O X1 só precisa de ${WRITE_SCOPE}: crie um app só com ele (INV-001)`,
        { details: { scopes: extra.slice(0, 10) } },
      );
    }
    return info;
  }

  async updateProductContent(
    update: ProductContentUpdate,
    options: ReaderCallOptions = {},
  ): Promise<ProductUpdateResult> {
    if (!GID_PRODUCT.test(update.gid)) {
      throw new ValidationError('shopify.bad_gid', 'GID de produto inválido');
    }
    const product: Record<string, unknown> = {
      id: update.gid,
      descriptionHtml: update.descriptionHtml,
    };
    if (update.seo) {
      const seo: Record<string, string | null> = {};
      if (update.seo.title !== undefined) seo.title = update.seo.title;
      if (update.seo.description !== undefined) seo.description = update.seo.description;
      if (Object.keys(seo).length > 0) product.seo = seo;
    }

    const data = await this.#caller.call(
      'productUpdate',
      PRODUCT_CONTENT_UPDATE,
      { product },
      ProductUpdateSchema,
      PRODUCT_CONTENT_UPDATE_COST,
      options,
    );
    const { product: written, userErrors } = data.productUpdate;
    if (userErrors.length > 0) {
      // A mensagem vem da Shopify (dado externo): entra truncada e só como texto, nunca como instrução.
      const shown = userErrors
        .slice(0, 3)
        .map(
          (e) =>
            `${e.field?.join('.') ?? '(geral)'}: ${e.message.replace(/\s+/g, ' ').slice(0, 120)}`,
        );
      throw new ShopifyError(
        'user_errors',
        `a Shopify recusou a gravação do produto: ${shown.join('; ')}`,
        { details: { fields: userErrors.map((e) => e.field?.join('.') ?? null) } },
      );
    }
    if (written === null) {
      throw new ShopifyError(
        'bad_response',
        'a Shopify respondeu sem erro e sem o produto gravado (productUpdate)',
      );
    }
    if (written.id !== update.gid) {
      throw new ShopifyError('bad_response', 'a Shopify gravou um produto diferente do pedido');
    }
    return { gid: written.id, updatedAt: written.updatedAt };
  }
}
