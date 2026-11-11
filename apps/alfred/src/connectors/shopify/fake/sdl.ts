/**
 * Um SUBCONJUNTO do schema da GraphQL Admin API da Shopify (versão fixada em `../version.ts`), escrito à mão com só os
 * tipos e campos que os conectores usam: as consultas do leitor (`../queries.ts`) e as DUAS mutações do escritor
 * (`productUpdate`, ADR-036, e `productCreate`, ADR-059; `../mutations.ts`). Duas funções:
 *  1. o teste de contrato valida cada documento contra ele (documento inválido quebra o CI, T-101, T-302);
 *  2. a Shopify FALSA o executa de verdade, então cada consulta e cada mutação roda como rodaria na loja.
 *
 * Limite honesto: é uma transcrição feita por quem escreve o conector, não a introspecção da Shopify. Ela pode errar
 * (um campo que a Shopify não tem; um que ela marca como opcional). Por isso o mesmo teste, com a variável
 * `SHOPIFY_SCHEMA_FILE` apontando para a introspecção oficial da versão, valida as consultas contra o schema REAL; o CI
 * faz isso todo dia (`.github/workflows/shopify-schema.yml`). Aumentou o uso de campos? Aumente aqui, no mesmo commit.
 */
export const SHOPIFY_SDL = /* GraphQL */ `
  scalar DateTime
  scalar HTML
  scalar Money
  scalar URL

  enum ProductStatus {
    ACTIVE
    ARCHIVED
    DRAFT
  }

  enum ProductSortKeys {
    CREATED_AT
    ID
    INVENTORY_TOTAL
    PRODUCT_TYPE
    PUBLISHED_AT
    RELEVANCE
    TITLE
    UPDATED_AT
    VENDOR
  }

  enum CurrencyCode {
    BRL
    CAD
    EUR
    GBP
    USD
  }

  enum CountPrecision {
    AT_LEAST
    EXACT
  }

  enum WebhookSubscriptionTopic {
    CHECKOUTS_CREATE
    CHECKOUTS_UPDATE
    CUSTOMERS_CREATE
    FULFILLMENTS_CREATE
    FULFILLMENTS_UPDATE
    INVENTORY_LEVELS_UPDATE
    ORDERS_CANCELLED
    ORDERS_PAID
    PRODUCTS_CREATE
    PRODUCTS_DELETE
    PRODUCTS_UPDATE
    REFUNDS_CREATE
  }

  type PageInfo {
    endCursor: String
    hasNextPage: Boolean!
    hasPreviousPage: Boolean!
    startCursor: String
  }

  type Count {
    count: Int!
    precision: CountPrecision!
  }

  type SEO {
    description: String
    title: String
  }

  input SEOInput {
    description: String
    title: String
  }

  input ProductUpdateInput {
    descriptionHtml: String
    id: ID
    seo: SEOInput
    status: ProductStatus
    tags: [String!]
    title: String
  }

  input ProductCreateInput {
    descriptionHtml: String
    handle: String
    productType: String
    seo: SEOInput
    status: ProductStatus
    tags: [String!]
    title: String
    vendor: String
  }

  type UserError {
    field: [String!]
    message: String!
  }

  type ProductCreatePayload {
    product: Product
    userErrors: [UserError!]!
  }

  type ProductUpdatePayload {
    product: Product
    userErrors: [UserError!]!
  }

  type Shop {
    currencyCode: CurrencyCode!
    ianaTimezone: String!
    id: ID!
    myshopifyDomain: String!
    name: String!
  }

  type AccessScope {
    description: String!
    handle: String!
  }

  type AppInstallation {
    accessScopes: [AccessScope!]!
    id: ID!
  }

  type InventoryItem {
    id: ID!
    variant: ProductVariant!
  }

  type ProductVariant {
    id: ID!
    inventoryItem: InventoryItem!
    inventoryQuantity: Int
    price: Money!
    product: Product!
    sku: String
    title: String!
  }

  type ProductVariantConnection {
    nodes: [ProductVariant!]!
    pageInfo: PageInfo!
  }

  type Product {
    createdAt: DateTime!
    description(truncateAt: Int): String!
    descriptionHtml: HTML!
    handle: String!
    id: ID!
    mediaCount(limit: Int, query: String): Count
    productType: String!
    seo: SEO!
    status: ProductStatus!
    tags: [String!]!
    title: String!
    updatedAt: DateTime!
    variants(
      after: String
      before: String
      first: Int
      last: Int
      reverse: Boolean
    ): ProductVariantConnection!
    vendor: String!
  }

  type ProductConnection {
    nodes: [Product!]!
    pageInfo: PageInfo!
  }

  type WebhookHttpEndpoint {
    callbackUrl: URL!
  }

  type WebhookEventBridgeEndpoint {
    arn: String!
  }

  type WebhookPubSubEndpoint {
    pubSubProject: String!
    pubSubTopic: String!
  }

  union WebhookSubscriptionEndpoint =
    | WebhookEventBridgeEndpoint
    | WebhookHttpEndpoint
    | WebhookPubSubEndpoint

  type WebhookSubscription {
    endpoint: WebhookSubscriptionEndpoint!
    id: ID!
    topic: WebhookSubscriptionTopic!
  }

  type WebhookSubscriptionConnection {
    nodes: [WebhookSubscription!]!
    pageInfo: PageInfo!
  }

  type QueryRoot {
    currentAppInstallation: AppInstallation!
    inventoryItem(id: ID!): InventoryItem
    product(id: ID!): Product
    products(
      after: String
      before: String
      first: Int
      last: Int
      query: String
      reverse: Boolean
      sortKey: ProductSortKeys
    ): ProductConnection!
    shop: Shop!
    webhookSubscriptions(after: String, first: Int, last: Int): WebhookSubscriptionConnection!
  }

  type MutationRoot {
    productCreate(product: ProductCreateInput): ProductCreatePayload
    productUpdate(product: ProductUpdateInput!): ProductUpdatePayload
  }

  schema {
    query: QueryRoot
    mutation: MutationRoot
  }
`;
