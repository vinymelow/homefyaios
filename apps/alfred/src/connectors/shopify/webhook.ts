/**
 * Webhooks da Shopify (T-103; IMPLEMENTATION.md §10.2): verificação da assinatura e tradução do corpo em evento do Ledger.
 *
 * O corpo de um webhook é dado NÃO confiável, mesmo assinado (INV-004): a assinatura prova de onde veio, não que o
 * conteúdo é seguro. Por isso:
 *  - só o necessário vira evento (o GID, a data, a quantidade): nome, e-mail, telefone e endereço do cliente nunca são
 *    lidos (§16.2), porque o schema abaixo não os declara e o zod descarta o que não declaramos;
 *  - o evento de produto carrega o GID, não o conteúdo: o sincronizador relê o produto na Shopify, com o token de leitura
 *    (`jobs/catalog`). O corpo do webhook nunca é gravado no espelho.
 */
import { createHash, createHmac, timingSafeEqual } from 'node:crypto';
import { IsoDateTime, ShopifyGid, type EventType, type SubjectType } from '@homefy/contracts';
import type { StoreSignalKind } from '@homefy/contracts/store-signals';
import { parseUsd, sumCents } from '@homefy/core';
import { z } from 'zod';
import type { WebhookSlug } from './version';

/** Referência opaca de um e-mail: `h:<sha256 hex>`. Nunca o e-mail cru vai para o Ledger nem para o banco (INV-004, §16.2). */
export function hashSubjectRef(email: string): string {
  return `h:${createHash('sha256').update(email.trim().toLowerCase()).digest('hex')}`;
}

/** `base64(HMAC-SHA256(corpo bruto, client secret))`: o valor do cabeçalho `X-Shopify-Hmac-SHA256`. */
export function signWebhookBody(rawBody: Uint8Array | string, secret: string): string {
  return createHmac('sha256', secret).update(rawBody).digest('base64');
}

/**
 * Confere a assinatura em tempo constante. Compara as duas representações base64 byte a byte (nada de decodificar o
 * cabeçalho: uma codificação "equivalente" mas diferente não passa). Ausente, vazia ou de outro tamanho = recusada.
 */
export function verifyWebhookSignature(
  rawBody: Uint8Array,
  header: string | undefined,
  secret: string,
): boolean {
  if (!header) return false;
  const expected = Buffer.from(signWebhookBody(rawBody, secret));
  const given = Buffer.from(header);
  return given.length === expected.length && timingSafeEqual(given, expected);
}

const NumericId = z.number().int().positive().safe();
const Money = z.string().regex(/^-?\d+(\.\d+)?$/);

const ProductBody = z.object({
  admin_graphql_api_id: ShopifyGid('Product'),
  updated_at: IsoDateTime,
});

const InventoryLevelBody = z.object({
  inventory_item_id: NumericId,
  // `null` quando o item não é estocado naquele local.
  available: z.number().int().nullable(),
});

const OrderPaidBody = z.object({
  admin_graphql_api_id: ShopifyGid('Order'),
  currency: z.string(),
  total_price: Money,
  line_items: z.array(
    z.object({
      // `null` em item avulso (sem variante cadastrada).
      variant_id: NumericId.nullable(),
      quantity: z.number().int().positive(),
      price: Money,
    }),
  ),
});

const RefundBody = z.object({
  order_id: NumericId,
  transactions: z
    .array(
      z.object({
        kind: z.string(),
        status: z.string(),
        amount: Money,
        currency: z.string().optional(),
      }),
    )
    .default([]),
});

export type MappedWebhook =
  | {
      kind: 'event';
      type: EventType;
      subject: { type: SubjectType; id: string };
      payload: Record<string, unknown>;
    }
  | {
      /** Um sinal da loja (M12; ADR-055 §6): a rota gera o id, insere em `store_signals` e emite `store.signal.received`. */
      kind: 'signal';
      signalKind: StoreSignalKind;
      /** E-mail hasheado ou referência opaca; nunca PII crua. */
      subjectRef: string;
      /** O mínimo (token, id, status, pergunta); DADO não confiável (INV-004). */
      payload: Record<string, unknown>;
    }
  | {
      /** Assinado e válido, mas sem o que um evento precisa (ex.: pedido só de itens avulsos). */
      kind: 'ignored';
      reason: string;
    };

const CheckoutBody = z.object({
  token: z.string().min(1).max(200).optional(),
  email: z.string().max(320).nullable().optional(),
});
const CustomerBody = z.object({
  admin_graphql_api_id: ShopifyGid('Customer'),
  email: z.string().max(320).nullable().optional(),
  email_marketing_consent: z
    .object({ state: z.string().max(40) })
    .nullable()
    .optional(),
});
const OrderCancelledBody = z.object({
  admin_graphql_api_id: ShopifyGid('Order'),
  cancel_reason: z.string().max(80).nullable().optional(),
});
const FulfillmentBody = z.object({
  admin_graphql_api_id: ShopifyGid('Fulfillment'),
  order_id: NumericId,
  status: z.string().max(40).nullable().optional(),
  shipment_status: z.string().max(60).nullable().optional(),
});

/**
 * Traduz o corpo (JSON já lido) no evento do Ledger. Lança `ZodError` (ou `ValidationError`, de `parseUsd`) se o
 * corpo não tem a forma esperada: quem chama trata como mudança de contrato da Shopify.
 */
export function mapWebhook(slug: WebhookSlug, body: unknown, webhookId: string): MappedWebhook {
  switch (slug) {
    case 'products-create':
    case 'products-update': {
      const b = ProductBody.parse(body);
      return {
        kind: 'event',
        type: slug === 'products-create' ? 'shopify.product.created' : 'shopify.product.updated',
        subject: { type: 'product', id: b.admin_graphql_api_id },
        payload: { gid: b.admin_graphql_api_id, updatedAt: b.updated_at, webhookId },
      };
    }
    case 'inventory-levels-update': {
      const b = InventoryLevelBody.parse(body);
      if (b.available === null)
        return { kind: 'ignored', reason: 'item sem estoque controlado neste local' };
      const gid = `gid://shopify/InventoryItem/${b.inventory_item_id}`;
      return {
        kind: 'event',
        type: 'shopify.inventory.updated',
        subject: { type: 'inventory_item', id: gid },
        payload: { inventoryItemGid: gid, available: b.available },
      };
    }
    case 'orders-paid': {
      const b = OrderPaidBody.parse(body);
      // INV-010: o dinheiro do sistema é USD. Pedido em outra moeda não vira centavo inventado.
      if (b.currency !== 'USD')
        return { kind: 'ignored', reason: `pedido em ${b.currency}, não em USD` };
      const lines = b.line_items.flatMap((l) =>
        l.variant_id === null
          ? []
          : [
              {
                variantGid: `gid://shopify/ProductVariant/${l.variant_id}`,
                quantity: l.quantity,
                unitPriceCents: parseUsd(l.price),
              },
            ],
      );
      if (lines.length === 0)
        return { kind: 'ignored', reason: 'pedido sem nenhum item de variante' };
      return {
        kind: 'event',
        type: 'shopify.order.paid',
        subject: { type: 'order', id: b.admin_graphql_api_id },
        payload: { orderGid: b.admin_graphql_api_id, lines, totalCents: parseUsd(b.total_price) },
      };
    }
    case 'refunds-create': {
      const b = RefundBody.parse(body);
      const orderGid = `gid://shopify/Order/${b.order_id}`;
      const refunded = sumCents(
        b.transactions
          .filter((t) => t.kind === 'refund' && t.status === 'success')
          .map((t) => parseUsd(t.amount)),
      );
      return {
        kind: 'event',
        type: 'shopify.refund.created',
        subject: { type: 'order', id: orderGid },
        payload: { orderGid, amountCents: refunded },
      };
    }
    case 'checkouts-create':
    case 'checkouts-update': {
      const b = CheckoutBody.parse(body);
      if (!b.email) return { kind: 'ignored', reason: 'checkout sem e-mail para referência' };
      return {
        kind: 'signal',
        signalKind: 'checkout_abandoned',
        subjectRef: hashSubjectRef(b.email),
        payload: b.token === undefined ? {} : { token: b.token },
      };
    }
    case 'customers-create': {
      const b = CustomerBody.parse(body);
      // Só vira sinal de cadastro quem consentiu em marketing (um cliente comum não é "cadastro na newsletter").
      if (b.email_marketing_consent?.state !== 'subscribed')
        return { kind: 'ignored', reason: 'cliente sem consentimento de marketing' };
      return {
        kind: 'signal',
        signalKind: 'newsletter_signup',
        subjectRef: b.email ? hashSubjectRef(b.email) : b.admin_graphql_api_id,
        payload: {},
      };
    }
    case 'orders-cancelled': {
      const b = OrderCancelledBody.parse(body);
      return {
        kind: 'signal',
        signalKind: 'order_cancelled',
        subjectRef: b.admin_graphql_api_id,
        payload: b.cancel_reason ? { cancelReason: b.cancel_reason } : {},
      };
    }
    case 'fulfillments-create':
    case 'fulfillments-update': {
      const b = FulfillmentBody.parse(body);
      return {
        kind: 'signal',
        signalKind: 'fulfillment_update',
        subjectRef: `gid://shopify/Order/${b.order_id}`,
        payload: {
          ...(b.status ? { status: b.status } : {}),
          ...(b.shipment_status ? { shipmentStatus: b.shipment_status } : {}),
        },
      };
    }
  }
}
