/**
 * Normalizador: transforma o produto como a Shopify o devolve (já validado por `schema.ts`) no que o Alfred guarda.
 *
 * O que ele decide, e por quê:
 *  - `hasText` × `hasHtml` (IMPLEMENTATION.md §10.2): a distinção entre `description` (texto puro) e `descriptionHtml`
 *    é a origem das pendências do catálogo. Uma página só com uma imagem tem HTML e não tem texto.
 *  - Dinheiro vira centavos inteiros por `parseUsd` (INV-010): nunca `float`. Valor com mais de duas casas lança,
 *    em vez de perder centavos em silêncio.
 *  - O hash do conteúdo é a prova barata de "nada mudou": a reconciliação noturna compara hashes, não campos.
 */
import { createHash } from 'node:crypto';
import { parseUsd } from '@homefy/core';
import type { CatalogProduct, CatalogVariant, ProductSnapshotPayload } from './reader';
import type { ProductNode, VariantNode } from './schema';

/** Muda quando a FORMA do hash muda (campo novo no conteúdo): todos os hashes mudam juntos, uma vez. */
export const HASH_VERSION = 'v1';

const nonEmpty = (value: string | null | undefined): string | null => {
  const trimmed = value?.trim();
  return trimmed ? trimmed : null;
};

export function normalizeVariant(node: VariantNode): CatalogVariant {
  return {
    gid: node.id,
    sku: nonEmpty(node.sku),
    title: node.title,
    priceCents: parseUsd(node.price),
    inventoryQuantity: node.inventoryQuantity,
    inventoryItemGid: node.inventoryItem.id,
  };
}

/** JSON canônico: chaves em ordem alfabética em todos os níveis, para o mesmo conteúdo dar sempre o mesmo hash. */
function canonical(value: unknown): string {
  if (Array.isArray(value)) return `[${value.map(canonical).join(',')}]`;
  if (value !== null && typeof value === 'object') {
    const entries = Object.entries(value as Record<string, unknown>)
      .filter(([, v]) => v !== undefined)
      .sort(([a], [b]) => (a < b ? -1 : a > b ? 1 : 0));
    return `{${entries.map(([k, v]) => `${JSON.stringify(k)}:${canonical(v)}`).join(',')}}`;
  }
  return JSON.stringify(value);
}

export function hashContent(snapshot: ProductSnapshotPayload): string {
  const content = {
    ...snapshot,
    // A ordem das tags e das variantes não é conteúdo: mudar a ordem não pode contar como mudança.
    tags: [...snapshot.tags].sort(),
    variants: [...snapshot.variants].sort((a, b) => (a.gid < b.gid ? -1 : a.gid > b.gid ? 1 : 0)),
  };
  return `${HASH_VERSION}:${createHash('sha256').update(canonical(content)).digest('hex')}`;
}

/**
 * @param node produto como veio da consulta (com a primeira fatia de variantes)
 * @param moreVariants variantes das páginas seguintes, quando o produto tem mais do que a primeira fatia
 */
export function normalizeProduct(
  node: ProductNode,
  moreVariants: readonly VariantNode[] = [],
): CatalogProduct {
  const variants = [...node.variants.nodes, ...moreVariants].map(normalizeVariant);
  const seenGids = new Set<string>();
  for (const variant of variants) {
    // A Shopify não repete variante; se repetir (paginação instável), o espelho ficaria com duas linhas da mesma PK.
    if (seenGids.has(variant.gid)) {
      throw new Error(`variante repetida na resposta da Shopify: ${variant.gid}`);
    }
    seenGids.add(variant.gid);
  }

  const snapshot: ProductSnapshotPayload = {
    gid: node.id,
    handle: node.handle,
    title: node.title,
    status: node.status,
    productType: nonEmpty(node.productType),
    vendor: nonEmpty(node.vendor),
    tags: node.tags,
    seo: { title: nonEmpty(node.seo.title), description: nonEmpty(node.seo.description) },
    description: node.description,
    descriptionHtml: node.descriptionHtml,
    mediaCount: node.mediaCount?.count ?? 0,
    variants,
  };

  const prices = variants.map((v) => v.priceCents);
  return {
    gid: node.id,
    handle: node.handle,
    title: node.title,
    status: node.status,
    productType: snapshot.productType,
    vendor: snapshot.vendor,
    tags: node.tags,
    seoTitle: snapshot.seo.title,
    seoDescription: snapshot.seo.description,
    hasText: node.description.trim().length > 0,
    hasHtml: node.descriptionHtml.trim().length > 0,
    mediaCount: snapshot.mediaCount,
    priceCents: prices.length === 0 ? null : Math.min(...prices),
    createdAt: node.createdAt,
    updatedAt: node.updatedAt,
    variants,
    contentHash: hashContent(snapshot),
    snapshot,
  };
}
