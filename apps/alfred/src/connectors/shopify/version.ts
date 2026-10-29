/**
 * O que está FIXADO no conector da Shopify (ADR-010, INV-007). Mudar qualquer valor daqui é um pull request revisado,
 * com o teste de contrato verde contra o schema da versão nova: a Shopify encerra versões em silêncio e uma consulta
 * que "funcionava" passa a devolver outra coisa.
 */

/** Versão da GraphQL Admin API. A variável `SHOPIFY_API_VERSION` precisa ser IGUAL a esta (a configuração confere). */
export const SHOPIFY_API_VERSION = '2026-10';

/** Único formato de host que o conector aceita: o token vai no cabeçalho, então o destino não pode ser outro. */
export const SHOP_DOMAIN_PATTERN = /^[a-z0-9][a-z0-9-]*\.myshopify\.com$/;

/** Escopos de LEITURA que o app da Shopify precisa ter no M1 (IMPLEMENTATION.md §1.2). `write_*` só no M3. */
export const REQUIRED_READ_SCOPES = [
  'read_products',
  'read_inventory',
  'read_orders',
  'read_themes',
] as const;

/** Tópicos de webhook que o Alfred assina (IMPLEMENTATION.md §10.2) e como aparecem na URL e no cabeçalho. */
export const WEBHOOK_TOPICS = {
  'products-create': { header: 'products/create', graphql: 'PRODUCTS_CREATE' },
  'products-update': { header: 'products/update', graphql: 'PRODUCTS_UPDATE' },
  'orders-paid': { header: 'orders/paid', graphql: 'ORDERS_PAID' },
  'refunds-create': { header: 'refunds/create', graphql: 'REFUNDS_CREATE' },
  'inventory-levels-update': {
    header: 'inventory_levels/update',
    graphql: 'INVENTORY_LEVELS_UPDATE',
  },
  // Sinais da loja na Retenção (M12; ADR-055 §6; T-1211): carrinho abandonado, cadastro, cancelamento e rastreio. Viram `store.signal.received`.
  'checkouts-create': { header: 'checkouts/create', graphql: 'CHECKOUTS_CREATE' },
  'checkouts-update': { header: 'checkouts/update', graphql: 'CHECKOUTS_UPDATE' },
  'customers-create': { header: 'customers/create', graphql: 'CUSTOMERS_CREATE' },
  'orders-cancelled': { header: 'orders/cancelled', graphql: 'ORDERS_CANCELLED' },
  'fulfillments-create': { header: 'fulfillments/create', graphql: 'FULFILLMENTS_CREATE' },
  'fulfillments-update': { header: 'fulfillments/update', graphql: 'FULFILLMENTS_UPDATE' },
} as const;

export type WebhookSlug = keyof typeof WEBHOOK_TOPICS;
export const WEBHOOK_SLUGS = Object.keys(WEBHOOK_TOPICS) as WebhookSlug[];

/** Caminho público de cada tópico, como o app da Shopify o declara (`/webhooks/shopify/<slug>`). */
export const webhookPath = (slug: WebhookSlug): string => `/webhooks/shopify/${slug}`;
