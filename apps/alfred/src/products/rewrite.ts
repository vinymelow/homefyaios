/**
 * "Reescrever a página" (`POST /api/products/:id/rewrite`; IMPLEMENTATION.md §11.2; RECONCILIATION G-63). Os produtos que o M1
 * trouxe da loja ficam em `INTAKE` ("a fila de trabalho do M2", G-14), mas o playbook só começa com `product.submitted`, que só
 * nascia de um link novo: nada levava um produto do catálogo ao motor. Aqui o dono informa o link do fornecedor (e custo, frete,
 * mercado, notas) de um produto que JÁ está na loja, e o mesmo `product.submitted` nasce com o produto existente como assunto.
 *
 * Vale para estágio `INTAKE` ou `BLOCKED`, sem execução viva e produto não removido da loja. Refazer uma página já publicada fica
 * para depois (reescrita sazonal). O orquestrador não muda: já inicia a execução de qualquer produto que exista.
 *
 * "Sem execução viva" inclui o pedido que acabou de entrar e ainda espera o orquestrador criar a execução (a janela de alguns
 * segundos entre o evento e a execução): sem isso, um segundo pedido nessa janela passaria e sobrescreveria o link, o custo e as
 * notas do primeiro, que o orquestrador já ia usar. O pedido pendente é o `product.submitted` do produto que ainda não iniciou
 * nenhuma execução (o orquestrador marca `startedByEvent` em cada execução que um evento inicia). Foi o e2e do M3 que achou.
 */
import type { ProductRewriteRequest, ProductRewriteResponse } from '@homefy/contracts';
import { ConflictError, NotFoundError } from '@homefy/core';
import type { PoolClient } from '@homefy/db';
import { emit } from '../ledger/emit';
import { assertLinkFree, supplierIdOf } from './submit';

export async function rewriteProduct(
  tx: PoolClient,
  productId: string,
  input: ProductRewriteRequest,
): Promise<ProductRewriteResponse> {
  const found = await tx.query<{
    stage: string;
    shopify_gid: string | null;
    removed_at: Date | null;
    title: string;
  }>('SELECT stage, shopify_gid, removed_at, title FROM products WHERE id = $1 FOR UPDATE', [
    productId,
  ]);
  const product = found.rows[0];
  if (!product) throw new NotFoundError('product.not_found', 'produto não encontrado');

  // Só o que já está na loja entra por aqui; produto novo entra por `POST /api/products`.
  if (product.removed_at !== null || product.shopify_gid === null) {
    throw new ConflictError(
      'product.not_rewritable',
      product.removed_at !== null
        ? 'Este produto saiu da loja: não há página para reescrever.'
        : 'Este produto ainda não está na loja. Envie o link pelo "Novo produto".',
    );
  }
  const live = await tx.query(
    `SELECT 1 FROM workflow_runs
      WHERE subject_type = 'product' AND subject_id = $1 AND state IN ('running', 'waiting', 'blocked') LIMIT 1`,
    [productId],
  );
  if (live.rows.length > 0) {
    throw new ConflictError(
      'product.already_in_progress',
      `Já há uma execução em andamento para "${product.title}". Abra-o no Pipeline para repetir ou cancelar.`,
    );
  }
  const waiting = await tx.query(
    `SELECT 1 FROM events e
      WHERE e.type = 'product.submitted' AND e.subject_type = 'product' AND e.subject_id = $1
        AND NOT EXISTS (SELECT 1 FROM workflow_runs r WHERE r.context ->> 'startedByEvent' = e.id::text)
      LIMIT 1`,
    [productId],
  );
  if (waiting.rows.length > 0) {
    throw new ConflictError(
      'product.already_in_progress',
      `O pedido para "${product.title}" acabou de entrar e espera o orquestrador começar. Abra-o no Pipeline em instantes.`,
    );
  }

  if (product.stage !== 'INTAKE' && product.stage !== 'BLOCKED') {
    throw new ConflictError(
      'product.not_rewritable',
      'Só se reescreve a página de um produto que está na fila de entrada ou bloqueado.',
    );
  }
  const sourceUrl = new URL(input.sourceUrl).toString();
  await assertLinkFree(tx, sourceUrl, productId);

  const supplierId = await supplierIdOf(tx, input.supplier);
  const market = input.market.toUpperCase();
  // O que é do dono entra no produto; o que é espelho da loja (título, preço, estado) continua como o sincronizador o deixou.
  await tx.query(
    `UPDATE products
        SET source_url = $2, supplier_id = $3, market = $4, unit_cost_cents = $5, shipping_cost_cents = $6,
            regulated = $7, notes = $8, category = COALESCE($9, category), updated_at = now()
      WHERE id = $1`,
    [
      productId,
      sourceUrl,
      supplierId,
      market,
      input.unitCostCents,
      input.shippingCostCents,
      input.regulated,
      input.notes || null,
      input.category ?? null,
    ],
  );
  const event = await emit(tx, {
    type: 'product.submitted',
    subject: { type: 'product', id: productId },
    actor: 'operator',
    payload: {
      sourceUrl,
      supplier: input.supplier,
      market,
      notes: input.notes,
      unitCostCents: input.unitCostCents,
      // Reescrita de um produto que o dono já tem na loja: modo link, sem metadados de descoberta.
      sourceMode: 'owner_submission',
      discovery: null,
    },
  });
  return {
    productId,
    eventId: event.id,
    stage: product.stage as ProductRewriteResponse['stage'],
    missingUnitCost: input.unitCostCents === null,
  };
}
