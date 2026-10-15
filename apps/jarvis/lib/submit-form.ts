/**
 * O formulário "Novo produto" (§13.2): a conversão dos campos digitados para o contrato `ProductSubmitRequest`. Dinheiro
 * entra como texto em dólar ("7,45" ou "7.45") e sai como centavos inteiros, sem passar por ponto flutuante (INV-010).
 */
import type { ProductDetail } from '@homefy/contracts';
import { parseUsd } from '@homefy/core';

export type MoneyInput = { ok: true; cents: number | null } | { ok: false };

/** Vazio é "não informei" (`null`); o resto precisa ser um valor em dólar com até duas casas. */
export function parseMoneyInput(text: string): MoneyInput {
  const trimmed = text.trim().replace(/^(?:US)?\$\s*/i, '');
  if (trimmed === '') return { ok: true, cents: null };
  const normalized = /^\d+,\d{1,2}$/.test(trimmed) ? trimmed.replace(',', '.') : trimmed;
  try {
    const cents = Number(parseUsd(normalized));
    return cents < 0 ? { ok: false } : { ok: true, cents };
  } catch {
    return { ok: false };
  }
}

export interface SubmitFields {
  sourceUrl: string;
  supplier: string;
  market: string;
  unitCost: string;
  shippingCost: string;
  title: string;
  category: string;
  notes: string;
  regulated: boolean;
}

export const EMPTY_FIELDS: SubmitFields = {
  sourceUrl: '',
  supplier: '',
  market: 'US',
  unitCost: '',
  shippingCost: '',
  title: '',
  category: '',
  notes: '',
  regulated: false,
};

function isHttpUrl(text: string): boolean {
  try {
    const { protocol } = new URL(text);
    return protocol === 'https:' || protocol === 'http:';
  } catch {
    return false;
  }
}

export type FieldErrors = Partial<Record<keyof SubmitFields, string>>;

/** O corpo do `POST /api/products` ou o erro de cada campo, em português. */
export function buildSubmitRequest(
  fields: SubmitFields,
): { ok: true; body: Record<string, unknown> } | { ok: false; errors: FieldErrors } {
  const errors: FieldErrors = {};

  const url = fields.sourceUrl.trim();
  if (!isHttpUrl(url) || url.length > 2000)
    errors.sourceUrl = 'Use o link da página do produto, começando com https://.';

  const supplier = fields.supplier.trim();
  if (supplier.length < 1 || supplier.length > 80)
    errors.supplier = 'Diga o fornecedor (até 80 letras).';

  const market = fields.market.trim();
  if (market.length < 2 || market.length > 8)
    errors.market = 'Use o código do mercado, por exemplo US.';

  const unit = parseMoneyInput(fields.unitCost);
  if (!unit.ok) errors.unitCost = 'Use um valor em dólar, por exemplo 7,45.';
  const shipping = parseMoneyInput(fields.shippingCost);
  if (!shipping.ok) errors.shippingCost = 'Use um valor em dólar, por exemplo 2,10.';

  if (fields.title.trim().length > 200) errors.title = 'No máximo 200 letras.';
  if (fields.category.trim().length > 80) errors.category = 'No máximo 80 letras.';
  if (fields.notes.trim().length > 2000) errors.notes = 'No máximo 2000 letras.';

  if (Object.keys(errors).length > 0 || !unit.ok || !shipping.ok) return { ok: false, errors };

  const title = fields.title.trim();
  const category = fields.category.trim();
  return {
    ok: true,
    body: {
      sourceUrl: url,
      supplier,
      market: market.toUpperCase(),
      unitCostCents: unit.cents,
      shippingCostCents: shipping.cents,
      notes: fields.notes.trim(),
      ...(title ? { title } : {}),
      ...(category ? { category } : {}),
      regulated: fields.regulated,
    },
  };
}

/**
 * O corpo do `POST /api/products/:id/rewrite` (G-63): o mesmo formulário sem o nome de trabalho, porque o produto já existe na
 * loja e o nome continua o dela.
 */
export function buildRewriteRequest(
  fields: SubmitFields,
): { ok: true; body: Record<string, unknown> } | { ok: false; errors: FieldErrors } {
  return buildSubmitRequest({ ...fields, title: '' });
}

/** Centavos inteiros como o dono digita ("7,45"), só com aritmética de inteiros (INV-010). */
export function centsToInput(value: number | null): string {
  if (value === null) return '';
  const whole = (value - (value % 100)) / 100;
  return `${whole},${String(value % 100).padStart(2, '0')}`;
}

/**
 * O que a tela já sabe de um produto que está na loja, para "Reescrever a página" vir preenchido. O NOME do fornecedor não
 * vem: o produto só guarda a ligação com ele (`hasSupplier`), e o campo `vendor` é o da Shopify, que não é o fornecedor.
 */
export function fieldsFromProduct(
  product: Pick<
    ProductDetail,
    'sourceUrl' | 'market' | 'unitCostCents' | 'shippingCostCents' | 'category' | 'regulated'
  >,
): SubmitFields {
  return {
    ...EMPTY_FIELDS,
    sourceUrl: product.sourceUrl ?? '',
    market: product.market,
    unitCost: centsToInput(product.unitCostCents),
    shippingCost: centsToInput(product.shippingCostCents),
    category: product.category ?? '',
    regulated: product.regulated,
  };
}

/**
 * "Reescrever a página" (G-63) vale para um produto que já está na loja (e não saiu dela), na fila de entrada ou bloqueado. A
 * Alfred confere o resto (por exemplo, uma execução ainda viva) e responde com a razão, que a tela mostra como está.
 */
export const canRewrite = (
  product: Pick<ProductDetail, 'stage' | 'shopifyStatus' | 'removed'>,
): boolean =>
  (product.stage === 'INTAKE' || product.stage === 'BLOCKED') &&
  product.shopifyStatus !== null &&
  !product.removed;
