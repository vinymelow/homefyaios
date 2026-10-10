/**
 * Em que estágio do pipeline um produto IMPORTADO da Shopify entra (decisão do M1, RECONCILIATION.md G-14). O estágio é
 * do orquestrador a partir daí: o sincronizador só o define na importação e não tem privilégio de coluna para mudá-lo
 * depois.
 *
 *  - já tem página (ativo, com `descriptionHtml`) → PUBLISHED: o pipeline não precisa refazê-la agora;
 *  - sem página (ativo sem HTML, ou rascunho)    → INTAKE: é a fila de trabalho do M2;
 *  - arquivado na Shopify                        → ARCHIVED.
 */
import type { ProductStage } from '@homefy/contracts';
import type { CatalogProduct } from '../../connectors/shopify/reader';

export function initialStage(product: Pick<CatalogProduct, 'status' | 'hasHtml'>): ProductStage {
  if (product.status === 'ARCHIVED') return 'ARCHIVED';
  if (product.status === 'ACTIVE' && product.hasHtml) return 'PUBLISHED';
  return 'INTAKE';
}

/** O texto do evento `product.stage.changed` na importação (aparece no feed do Jarvis). */
export function importReason(product: Pick<CatalogProduct, 'status' | 'hasHtml'>): string {
  const status = { ACTIVE: 'ativo', DRAFT: 'rascunho', ARCHIVED: 'arquivado' }[product.status];
  return `importado da Shopify (${status}, ${product.hasHtml ? 'com' : 'sem'} página em HTML)`;
}
