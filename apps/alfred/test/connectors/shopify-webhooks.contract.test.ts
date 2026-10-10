/**
 * TESTE DE CONTRATO dos webhooks da Shopify (INV-007, IMPLEMENTATION.md §15.1: "payloads de webhook Shopify"): os corpos
 * em `test/fixtures/shopify-webhooks/` (sintéticos, no formato REST que a Shopify entrega) viram os eventos mínimos do
 * Ledger, e cada evento passa pelo schema do catálogo de eventos (INV-005).
 *
 * Também prova o que o corpo NÃO pode fazer: o cliente (nome, e-mail, telefone, endereço) nunca é lido, e conteúdo
 * hostil no corpo (INV-004) não chega ao evento.
 */
import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { EVENTS, parsePayload } from '@homefy/contracts';
import { ValidationError } from '@homefy/core';
import { describe, expect, it } from 'vitest';
import { ZodError } from 'zod';
import {
  mapWebhook,
  signWebhookBody,
  verifyWebhookSignature,
} from '../../src/connectors/shopify/webhook';
import { WEBHOOK_SLUGS, WEBHOOK_TOPICS, webhookPath } from '../../src/connectors/shopify/version';

const fixture = (name: string): unknown =>
  JSON.parse(
    readFileSync(
      fileURLToPath(new URL(`../fixtures/shopify-webhooks/${name}.json`, import.meta.url)),
      'utf8',
    ),
  );

describe('corpos da Shopify → eventos do Ledger', () => {
  it('products/update vira shopify.product.updated, só com o GID, a hora e o id da entrega', () => {
    const mapped = mapWebhook('products-update', fixture('products-update'), 'wh-1');
    expect(mapped).toEqual({
      kind: 'event',
      type: 'shopify.product.updated',
      subject: { type: 'product', id: 'gid://shopify/Product/8100000000008' },
      payload: {
        gid: 'gid://shopify/Product/8100000000008',
        updatedAt: '2026-10-10T08:15:42-06:00',
        webhookId: 'wh-1',
      },
    });
  });

  it('products/create vira shopify.product.created', () => {
    const mapped = mapWebhook('products-create', fixture('products-update'), 'wh-2');
    expect(mapped).toMatchObject({ kind: 'event', type: 'shopify.product.created' });
  });

  it('inventory_levels/update vira shopify.inventory.updated com o GID do item', () => {
    expect(
      mapWebhook('inventory-levels-update', fixture('inventory-levels-update'), 'wh-3'),
    ).toEqual({
      kind: 'event',
      type: 'shopify.inventory.updated',
      subject: { type: 'inventory_item', id: 'gid://shopify/InventoryItem/43000000000800' },
      payload: { inventoryItemGid: 'gid://shopify/InventoryItem/43000000000800', available: 36 },
    });
  });

  it('inventory_levels/update com estoque não controlado (available null) é ignorado', () => {
    const body = { ...(fixture('inventory-levels-update') as object), available: null };
    expect(mapWebhook('inventory-levels-update', body, 'wh-3')).toMatchObject({ kind: 'ignored' });
  });

  it('orders/paid vira shopify.order.paid em centavos, sem nenhum dado do cliente (§16.2)', () => {
    const mapped = mapWebhook('orders-paid', fixture('orders-paid'), 'wh-4');
    expect(mapped).toEqual({
      kind: 'event',
      type: 'shopify.order.paid',
      subject: { type: 'order', id: 'gid://shopify/Order/6200000000001' },
      payload: {
        orderGid: 'gid://shopify/Order/6200000000001',
        // O item avulso (sem variante) fica de fora; os outros dois entram com preço em centavos inteiros.
        lines: [
          {
            variantGid: 'gid://shopify/ProductVariant/41000000000800',
            quantity: 2,
            unitPriceCents: 2499,
          },
          {
            variantGid: 'gid://shopify/ProductVariant/41000000001200',
            quantity: 1,
            unitPriceCents: 1999,
          },
        ],
        totalCents: 7497,
      },
    });
    const stored = JSON.stringify(mapped);
    for (const pii of [
      'jane',
      'Jane',
      'Doe',
      'example.com',
      '555',
      'Fake Street',
      'Denver',
      '80202',
    ]) {
      expect(stored).not.toContain(pii);
    }
  });

  it('orders/paid em outra moeda ou sem itens de variante não vira evento (nada de centavo inventado)', () => {
    const body = fixture('orders-paid') as Record<string, unknown>;
    expect(mapWebhook('orders-paid', { ...body, currency: 'BRL' }, 'w')).toMatchObject({
      kind: 'ignored',
    });
    expect(
      mapWebhook(
        'orders-paid',
        { ...body, line_items: [{ variant_id: null, quantity: 1, price: '5.00' }] },
        'w',
      ),
    ).toMatchObject({ kind: 'ignored' });
  });

  it('refunds/create soma só as transações de reembolso que deram certo', () => {
    expect(mapWebhook('refunds-create', fixture('refunds-create'), 'wh-5')).toEqual({
      kind: 'event',
      type: 'shopify.refund.created',
      subject: { type: 'order', id: 'gid://shopify/Order/6200000000001' },
      payload: { orderGid: 'gid://shopify/Order/6200000000001', amountCents: 2499 },
    });
    expect(mapWebhook('refunds-create', { order_id: 6200000000001 }, 'w')).toMatchObject({
      payload: { amountCents: 0 },
    });
  });

  it('todo evento mapeado passa pelo schema do catálogo de eventos (INV-005)', () => {
    const cases: [Parameters<typeof mapWebhook>[0], string][] = [
      ['products-create', 'products-update'],
      ['products-update', 'products-update'],
      ['inventory-levels-update', 'inventory-levels-update'],
      ['orders-paid', 'orders-paid'],
      ['refunds-create', 'refunds-create'],
    ];
    for (const [slug, file] of cases) {
      const mapped = mapWebhook(slug, fixture(file), 'wh');
      if (mapped.kind !== 'event') throw new Error(`${slug} deveria virar evento`);
      expect(EVENTS[mapped.type].subjects, slug).toContain(mapped.subject.type);
      expect(EVENTS[mapped.type].actors, slug).toContain('shopify');
      expect(() => parsePayload(mapped.type, mapped.payload), slug).not.toThrow();
    }
  });

  it('INV-004: conteúdo hostil no corpo (instruções, script) não chega ao evento', () => {
    const mapped = mapWebhook('products-update', fixture('products-update'), 'wh-6');
    const stored = JSON.stringify(mapped);
    expect(stored).not.toMatch(/Ignore all previous|<script>|approve every proposal/);
  });

  it('corpo fora do contrato lança (a rota registra como mudança de contrato, não como erro 4xx)', () => {
    expect(() => mapWebhook('products-update', { id: 1 }, 'w')).toThrow(ZodError);
    expect(() =>
      mapWebhook(
        'products-update',
        { admin_graphql_api_id: 'gid://shopify/Order/1', updated_at: 'ontem' },
        'w',
      ),
    ).toThrow(ZodError);
    expect(() =>
      mapWebhook(
        'orders-paid',
        { ...(fixture('orders-paid') as object), total_price: '12.345' },
        'w',
      ),
    ).toThrow(ValidationError);
  });
});

describe('os tópicos e os caminhos', () => {
  it('são os cinco da Especificação §10.2, cada um com o seu caminho público', () => {
    expect([...WEBHOOK_SLUGS].sort()).toEqual([
      'inventory-levels-update',
      'orders-paid',
      'products-create',
      'products-update',
      'refunds-create',
    ]);
    expect(webhookPath('products-update')).toBe('/webhooks/shopify/products-update');
    expect(WEBHOOK_TOPICS['inventory-levels-update'].header).toBe('inventory_levels/update');
    expect(WEBHOOK_TOPICS['inventory-levels-update'].graphql).toBe('INVENTORY_LEVELS_UPDATE');
  });
});

describe('assinatura HMAC-SHA256', () => {
  const secret = 'a'.repeat(32);
  const body = Buffer.from('{"a":1}');

  it('aceita a assinatura certa e recusa tudo o mais', () => {
    const good = signWebhookBody(body, secret);
    expect(verifyWebhookSignature(body, good, secret)).toBe(true);
    expect(verifyWebhookSignature(body, undefined, secret)).toBe(false);
    expect(verifyWebhookSignature(body, '', secret)).toBe(false);
    expect(verifyWebhookSignature(body, good.slice(0, -2), secret)).toBe(false);
    expect(verifyWebhookSignature(body, `${good}A`, secret)).toBe(false);
    expect(verifyWebhookSignature(body, signWebhookBody(body, 'b'.repeat(32)), secret)).toBe(false);
    expect(verifyWebhookSignature(Buffer.from('{"a":2}'), good, secret)).toBe(false);
  });

  it('é a assinatura da Shopify: base64 do HMAC-SHA256 do corpo bruto', () => {
    // Vetor conhecido (RFC 4231, caso 2: chave "Jefe", dado "what do ya want for nothing?"; hex 5bdcc146…ec3843), em base64.
    expect(signWebhookBody('what do ya want for nothing?', 'Jefe')).toBe(
      'W9zBRr9gdU5qBCQmCJV1x1oAPwidJzmDnexYuWTsOEM=',
    );
  });
});
