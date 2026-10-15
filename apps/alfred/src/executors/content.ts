/**
 * O que o X1 escreve numa página e como confere (RECONCILIATION G-67): a descrição em HTML e o SEO. Peças puras:
 *  - `normalizeHtml`: a forma em que o HTML escrito e o HTML relido da loja são comparados. A Shopify reformata espaços e
 *    quebras de linha; o que importa é que a página seja a MESMA, não que os bytes sejam;
 *  - `fieldsHash`: a impressão dos campos que o X1 toca, na forma normalizada. É a base da verificação ("a loja ficou como
 *    mandei") e da detecção de deriva ("alguém editou a página depois de mim"). Não usa o `contentHash` do catálogo, que
 *    inclui estoque e preço das variantes e muda a cada pedido, sem que ninguém tenha mexido na página;
 *  - `applyUpdate`: o estado em que a loja DEVE ficar depois de uma escrita (o antes, com o que o X1 grava por cima).
 */
import { createHash } from 'node:crypto';
import type { CatalogProduct, ProductSnapshotPayload } from '../connectors/shopify/reader';

/** Mesmo texto, outro espaçamento: quebras de linha unificadas, espaço entre tags removido, espaços em sequência colapsados. */
export function normalizeHtml(html: string): string {
  return html.replace(/\r\n?/g, '\n').replace(/>\s+</g, '><').replace(/\s+/g, ' ').trim();
}

/** Os campos de uma página que o X1 lê, escreve e restaura. */
export interface PageFields {
  descriptionHtml: string;
  seoTitle: string | null;
  seoDescription: string | null;
}

const blankToNull = (value: string | null | undefined): string | null => {
  const trimmed = value?.trim();
  return trimmed ? trimmed : null;
};

/** Os campos na forma em que são comparados. */
export function comparable(fields: PageFields): PageFields {
  return {
    descriptionHtml: normalizeHtml(fields.descriptionHtml),
    seoTitle: blankToNull(fields.seoTitle),
    seoDescription: blankToNull(fields.seoDescription),
  };
}

export function fieldsHash(fields: PageFields): string {
  const c = comparable(fields);
  // Ordem fixa: o mesmo conteúdo dá sempre o mesmo hash.
  const canonical = JSON.stringify([c.descriptionHtml, c.seoTitle, c.seoDescription]);
  return `f1:${createHash('sha256').update(canonical).digest('hex')}`;
}

/** Os campos da página como a loja os tem agora (uma releitura do produto). */
export const fieldsOfProduct = (product: CatalogProduct): PageFields => ({
  descriptionHtml: product.snapshot.descriptionHtml,
  seoTitle: product.seoTitle,
  seoDescription: product.seoDescription,
});

/** Os campos da página como estavam no snapshot (`shopify_snapshots.payload`). */
export const fieldsOfSnapshot = (snapshot: ProductSnapshotPayload): PageFields => ({
  descriptionHtml: snapshot.descriptionHtml,
  seoTitle: snapshot.seo.title,
  seoDescription: snapshot.seo.description,
});

/** O que o X1 grava: o HTML e, quando a copy aprovada tem, o título e a descrição do SEO. Chave ausente = a loja mantém. */
export interface PageUpdate {
  descriptionHtml: string;
  seo?: { title?: string | null; description?: string | null };
}

/** O estado em que a página deve ficar: o de antes, com o que a escrita troca por cima. */
export function applyUpdate(before: PageFields, update: PageUpdate): PageFields {
  return {
    descriptionHtml: update.descriptionHtml,
    seoTitle: update.seo?.title === undefined ? before.seoTitle : update.seo.title,
    seoDescription:
      update.seo?.description === undefined ? before.seoDescription : update.seo.description,
  };
}

/** O que diverge entre a loja e o que se queria: uma lista vazia significa "a loja ficou como mandei". */
export function divergences(live: PageFields, wanted: PageFields): string[] {
  const a = comparable(live);
  const b = comparable(wanted);
  const out: string[] = [];
  if (a.descriptionHtml !== b.descriptionHtml) out.push('descriptionHtml');
  if (a.seoTitle !== b.seoTitle) out.push('seo.title');
  if (a.seoDescription !== b.seoDescription) out.push('seo.description');
  return out;
}
