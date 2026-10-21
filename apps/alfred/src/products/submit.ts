/**
 * O envio de um produto novo (`POST /api/products`; IMPLEMENTATION.md §11.2, §13.2 "Novo produto"; RECONCILIATION G-51).
 *
 * O produto nasce em `SUBMITTED` (o banco exige, `products_insert_guard`) e o evento `product.submitted` entra no Ledger na
 * MESMA transação: ou os dois existem ou nenhum. É o evento que dá partida no playbook (o orquestrador o consome). Tudo que o
 * dono digita é DADO, nunca instrução (INV-004): as notas seguem para os agentes dentro de um envelope `untrusted`.
 */
import type { ProductSubmitRequest, ProductSubmitResponse } from '@homefy/contracts';
import { ConflictError, uuidv7 } from '@homefy/core';
import type { PoolClient } from '@homefy/db';
import { emit } from '../ledger/emit';

const SUPPLIER_CHANNELS = ['cj', 'dsers', 'autods', 'direct'] as const;

/**
 * Um nome de trabalho a partir do link (`…/item/fridge-rack` → "Fridge Rack"). O A1 confirma o produto de verdade; o dono pode
 * dar o nome no envio. Sem palavras legíveis no caminho, usa o domínio.
 */
export function deriveTitle(sourceUrl: string): string {
  const url = new URL(sourceUrl);
  const last = decodeURIComponent(url.pathname.split('/').filter(Boolean).pop() ?? '');
  const words = last
    .replace(/\.[a-z0-9]{2,5}$/i, '')
    .split(/[-_+\s]+/)
    .filter((w) => /[a-z]/i.test(w) && !/^\d+$/.test(w));
  const title = words.map((w) => w.charAt(0).toUpperCase() + w.slice(1).toLowerCase()).join(' ');
  if (title.length >= 3) return title.slice(0, 200);
  return `Produto de ${url.hostname.replace(/^www\./, '')}`.slice(0, 200);
}

/** Acha o fornecedor pelo nome (sem distinguir maiúsculas) ou o cadastra. Dois envios juntos não o duplicam. */
export async function supplierIdOf(tx: PoolClient, name: string): Promise<string> {
  const key = name.toLowerCase();
  await tx.query('SELECT pg_advisory_xact_lock(hashtextextended($1, 0))', [`supplier:${key}`]);
  const found = await tx.query<{ id: string }>(
    'SELECT id FROM suppliers WHERE lower(name) = $1 ORDER BY created_at LIMIT 1',
    [key],
  );
  if (found.rows[0]) return found.rows[0].id;
  const id = uuidv7();
  const channel = (SUPPLIER_CHANNELS as readonly string[]).includes(key) ? key : null;
  await tx.query('INSERT INTO suppliers (id, name, channel) VALUES ($1, $2, $3)', [
    id,
    name,
    channel,
  ]);
  return id;
}

/**
 * Os agentes custam dinheiro de verdade (INV-011): o mesmo link não entra duas vezes enquanto uma execução dele está viva. "Viva"
 * inclui o produto que acabou de ser enviado e ainda espera o orquestrador criar a execução (estágio SUBMITTED): sem isso, um
 * segundo envio nos primeiros segundos passaria e os agentes rodariam duas vezes sobre o mesmo link. `exceptProductId` deixa o
 * produto que está sendo reescrito de fora da conta (ele tem o próprio teste de execução viva).
 */
export async function assertLinkFree(
  tx: PoolClient,
  sourceUrl: string,
  exceptProductId: string | null,
): Promise<void> {
  const duplicate = await tx.query<{ title: string }>(
    `SELECT p.title FROM products p
      WHERE p.source_url = $1
        AND ($2::uuid IS NULL OR p.id <> $2::uuid)
        AND (p.stage = 'SUBMITTED'
             OR EXISTS (SELECT 1 FROM workflow_runs r
                         WHERE r.subject_type = 'product' AND r.subject_id = p.id::text
                           AND r.state IN ('running', 'waiting', 'blocked')))
      LIMIT 1`,
    [sourceUrl, exceptProductId],
  );
  if (duplicate.rows[0]) {
    throw new ConflictError(
      'product.already_in_progress',
      `Este link já está em andamento no produto "${duplicate.rows[0].title}". Abra-o no Pipeline para repetir ou cancelar.`,
    );
  }
}

export async function submitProduct(
  tx: PoolClient,
  input: ProductSubmitRequest,
): Promise<ProductSubmitResponse> {
  const sourceUrl = new URL(input.sourceUrl).toString();

  await assertLinkFree(tx, sourceUrl, null);

  const supplierId = await supplierIdOf(tx, input.supplier);
  const productId = uuidv7();
  const title = input.title ?? deriveTitle(sourceUrl);
  const market = input.market.toUpperCase();
  await tx.query(
    `INSERT INTO products
       (id, title, stage, category, market, source_url, supplier_id, unit_cost_cents, shipping_cost_cents, regulated, notes)
     VALUES ($1, $2, 'SUBMITTED', $3, $4, $5, $6, $7, $8, $9, $10)`,
    [
      productId,
      title,
      input.category ?? null,
      market,
      sourceUrl,
      supplierId,
      input.unitCostCents,
      input.shippingCostCents,
      input.regulated,
      input.notes || null,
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
      // O dono mandou o link (M5a): modo link, sem metadados de descoberta.
      sourceMode: 'owner_submission',
      discovery: null,
    },
  });
  return {
    productId,
    eventId: event.id,
    title,
    stage: 'SUBMITTED',
    missingUnitCost: input.unitCostCents === null,
  };
}
