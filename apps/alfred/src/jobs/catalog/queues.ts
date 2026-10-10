/**
 * As filas do catálogo (M1). As filas são criadas pelo migrador (`alfred migrate`), que também fixa a política de
 * tentativas de cada uma: um job que falha (a Shopify fora do ar, um erro de rede) é refeito com espera crescente em vez
 * de ficar para a próxima reconciliação, 24 horas depois.
 */
import type { QueueSpec } from '@homefy/db';

export const CATALOG_QUEUES = {
  /** Sincronização completa ou reconciliação noturna. Alimentada pelo agendador diário e pelo boot, não pelo Ledger. */
  sync: 'catalog.sync',
  /** Um produto, quando a Shopify avisa (webhook) que ele nasceu ou mudou. Alimentada pelo despachante do Ledger. */
  product: 'catalog.product.sync',
  /** O produto dono de um item de estoque que mudou. Alimentada pelo despachante do Ledger. */
  inventory: 'catalog.inventory.sync',
} as const;

/** Tentativas: 6 no total, a primeira espera 1 min e dobra (1, 2, 4, 8, 16 min). */
const RETRY = { retryLimit: 5, retryDelaySeconds: 60, retryBackoff: true } as const;

export const CATALOG_QUEUE_SPECS: readonly QueueSpec[] = [
  // Uma sincronização completa lê o catálogo inteiro respeitando o limite de custo da Shopify: pode demorar minutos.
  // `short`: um pedido de sincronização enquanto outro ainda espera é desnecessário (o que espera já relê tudo), então a
  // fila o recusa em vez de acumular. É também o que impede duas cargas iniciais seguidas.
  { name: CATALOG_QUEUES.sync, policy: 'short', ...RETRY, expireInSeconds: 1_800 },
  { name: CATALOG_QUEUES.product, ...RETRY, expireInSeconds: 300 },
  { name: CATALOG_QUEUES.inventory, ...RETRY, expireInSeconds: 300 },
];
