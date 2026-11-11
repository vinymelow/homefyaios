/**
 * As consultas GraphQL do conector de LEITURA da Shopify, escritas à mão e em um lugar só.
 *
 * Elas são contrato (INV-007): o teste `test/connectors/shopify.contract.test.ts` valida CADA documento daqui contra o
 * schema da versão fixada, e os schemas zod de `schema.ts` leem exatamente estes campos. Mudou um campo? Mude os
 * três lugares no mesmo commit; o teste acusa se um deles ficou para trás.
 *
 * Nenhuma delas escreve na loja: só `query`. (A única mutação do conector, criar assinaturas de webhook, não existe no
 * M1: o app declara os webhooks na própria configuração, e o registro por código entra com o executor no M3.)
 */

const VARIANT_FIELDS = `id sku title price inventoryQuantity inventoryItem { id }`;

const PRODUCT_FIELDS = `
      id
      handle
      title
      status
      productType
      vendor
      tags
      description
      descriptionHtml
      createdAt
      updatedAt
      seo { title description }
      mediaCount { count }
      variants(first: $variantsFirst) {
        pageInfo { hasNextPage endCursor }
        nodes { ${VARIANT_FIELDS} }
      }`;

/** Quem somos e o que o token pode: a loja certa, em dólar, e SEM escopo de escrita (INV-001). */
export const SHOP_AND_SCOPES = `
query CatalogShopAndScopes {
  shop { name myshopifyDomain currencyCode ianaTimezone }
  currentAppInstallation { accessScopes { handle } }
}`;

/** Uma página do catálogo. Ordenada por `ID`: a ordem não muda enquanto percorremos. */
export const PRODUCTS_PAGE = `
query CatalogProductsPage($first: Int!, $after: String, $variantsFirst: Int!) {
  products(first: $first, after: $after, sortKey: ID) {
    pageInfo { hasNextPage endCursor }
    nodes {${PRODUCT_FIELDS}
    }
  }
}`;

/** Um produto pelo GID (webhook de produto e de estoque). `null` quando não existe mais. */
export const PRODUCT_BY_ID = `
query CatalogProduct($id: ID!, $variantsFirst: Int!) {
  product(id: $id) {${PRODUCT_FIELDS}
  }
}`;

/** Variantes além das primeiras de um produto (a consulta de produto traz só uma fatia). */
export const PRODUCT_VARIANTS_PAGE = `
query CatalogProductVariants($id: ID!, $first: Int!, $after: String) {
  product(id: $id) {
    id
    variants(first: $first, after: $after) {
      pageInfo { hasNextPage endCursor }
      nodes { ${VARIANT_FIELDS} }
    }
  }
}`;

/** De que produto é este item de estoque (o webhook de estoque só traz o item). */
export const PRODUCT_OF_INVENTORY_ITEM = `
query CatalogInventoryItemProduct($id: ID!) {
  inventoryItem(id: $id) { id variant { id product { id } } }
}`;

/**
 * Os produtos que carregam uma etiqueta (ADR-059): é como o executor descobre que o rascunho de uma proposta JÁ foi criado
 * (uma queda entre a criação e o registro não cria um segundo produto). A busca da Shopify é aproximada: quem chama confere a
 * etiqueta exata em `tags`.
 */
export const PRODUCT_IDS_BY_TAG = `
query CatalogProductIdsByTag($query: String!, $first: Int!) {
  products(first: $first, query: $query) {
    nodes { id status tags }
  }
}`;

/** Assinaturas de webhook que o app tem hoje: a conferência de que a Shopify entrega o que esperamos. */
export const WEBHOOK_SUBSCRIPTIONS = `
query CatalogWebhookSubscriptions($first: Int!) {
  webhookSubscriptions(first: $first) {
    nodes {
      id
      topic
      endpoint { __typename ... on WebhookHttpEndpoint { callbackUrl } }
    }
  }
}`;

/** Todos os documentos, para o teste de contrato percorrer sem esquecer nenhum. */
export const ALL_QUERIES = {
  SHOP_AND_SCOPES,
  PRODUCTS_PAGE,
  PRODUCT_BY_ID,
  PRODUCT_VARIANTS_PAGE,
  PRODUCT_OF_INVENTORY_ITEM,
  PRODUCT_IDS_BY_TAG,
  WEBHOOK_SUBSCRIPTIONS,
} as const;

/**
 * Estimativa do custo pedido (pontos) de uma página de produtos, pela regra pública da Shopify: objeto = 1; conexão =
 * 2 + (quantos pedimos × o custo de cada item). Por produto: ele (1) + `seo` (1) + `mediaCount` (1) + a conexão de
 * variantes (2 + variantes × 2: a variante e o `inventoryItem`) = 5 + 2 × variantes.
 *
 * É uma ESTIMATIVA para decidir quanto esperar antes de pedir; quem manda é o `extensions.cost` que a Shopify devolve.
 * O teto por consulta é 1.000 pontos: com 10 variantes, 25 produtos custam 627 (cabe) e 50 custam 1.252 (não cabe).
 */
export function estimateProductsPageCost(first: number, variantsFirst: number): number {
  return 2 + first * (5 + 2 * variantsFirst);
}

/** O mesmo para um produto só (`product(id:)`). */
export function estimateProductCost(variantsFirst: number): number {
  return 5 + 2 * variantsFirst;
}
