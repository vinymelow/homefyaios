/**
 * O formulário "Novo produto" (§13.2): a conversão dos campos digitados para o contrato `ProductSubmitRequest`. Dinheiro
 * entra como texto em dólar ("7,45" ou "7.45") e sai como centavos inteiros, sem passar por ponto flutuante (INV-010).
 */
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
