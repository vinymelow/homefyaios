/**
 * Entrega de webhook da Shopify, como a Shopify a faria: corpo JSON BRUTO, assinado com o HMAC-SHA256 (base64) do client
 * secret em `X-Shopify-Hmac-Sha256`, mais a loja, o tópico e o identificador da entrega. Vai DIRETO à Alfred, que é por
 * onde o Caddy da borda a entrega em produção (`/webhooks/shopify/*`); o Jarvis não participa.
 *
 * A assinatura é calculada AQUI, por conta própria, e não com o código da Alfred: se os dois discordarem sobre o
 * algoritmo, o teste falha em vez de passar por engano (IMPLEMENTATION.md §10.2).
 */
import { createHmac, randomUUID } from 'node:crypto';
import { ALFRED_URL, FAKE_SHOP_DOMAIN, SHOPIFY_CLIENT_SECRET } from './env';

export interface Delivery {
  /** O caminho público: `/webhooks/shopify/<slug>`. */
  slug: string;
  /** O cabeçalho `X-Shopify-Topic`. */
  topic: string;
  body: unknown;
  /** `X-Shopify-Webhook-Id`: a Shopify repete o mesmo id ao reenviar a entrega. */
  webhookId?: string;
  /** Falsificação: assina com outro segredo. */
  secret?: string;
  /** Falsificação: sem o cabeçalho de assinatura. */
  unsigned?: boolean;
  /** Falsificação: outra loja. */
  shopDomain?: string;
}

export interface Received {
  status: number;
  webhookId: string;
  /** O `code` do problem+json, quando a Alfred recusou. */
  code?: string;
}

export const sign = (raw: string, secret: string): string =>
  createHmac('sha256', secret).update(raw).digest('base64');

export async function deliver(delivery: Delivery): Promise<Received> {
  const webhookId = delivery.webhookId ?? randomUUID();
  const raw = JSON.stringify(delivery.body);
  const headers: Record<string, string> = {
    'content-type': 'application/json',
    'x-shopify-topic': delivery.topic,
    'x-shopify-shop-domain': delivery.shopDomain ?? FAKE_SHOP_DOMAIN,
    'x-shopify-webhook-id': webhookId,
    'x-shopify-api-version': '2026-10',
  };
  if (!delivery.unsigned) {
    headers['x-shopify-hmac-sha256'] = sign(raw, delivery.secret ?? SHOPIFY_CLIENT_SECRET());
  }
  const response = await fetch(`${ALFRED_URL}/webhooks/shopify/${delivery.slug}`, {
    method: 'POST',
    headers,
    body: raw,
  });
  const text = await response.text();
  let code: string | undefined;
  try {
    code = (JSON.parse(text) as { code?: string }).code;
  } catch {
    /* corpo vazio ({} do 200) ou texto: sem código */
  }
  return { status: response.status, webhookId, ...(code === undefined ? {} : { code }) };
}

/** `products/update` para um produto, com um corpo parecido com o da Shopify (os campos além de GID e data são descartados). */
export const productUpdate = (
  gid: string,
  extra: Record<string, unknown> = {},
  webhookId?: string,
): Delivery => ({
  slug: 'products-update',
  topic: 'products/update',
  body: {
    id: Number(gid.split('/').at(-1)),
    admin_graphql_api_id: gid,
    updated_at: new Date().toISOString(),
    ...extra,
  },
  ...(webhookId === undefined ? {} : { webhookId }),
});

/** `inventory_levels/update` para um item de estoque. */
export const inventoryUpdate = (inventoryItemId: number, available: number): Delivery => ({
  slug: 'inventory-levels-update',
  topic: 'inventory_levels/update',
  body: {
    inventory_item_id: inventoryItemId,
    location_id: 1,
    available,
    updated_at: new Date().toISOString(),
  },
});
