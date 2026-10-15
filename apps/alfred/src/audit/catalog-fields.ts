/**
 * Os campos do produto NA LOJA que o Auditor lê (título, fornecedor, tipo e tags) e o pipeline NÃO escreve (RECONCILIATION G-74).
 * O X1 grava só a descrição e o SEO (G-66) e nenhum agente produz tags: um problema num destes campos não se conserta
 * reescrevendo a página. `REWORK` o devolveria ao redator três vezes (três rodadas de agentes, dinheiro de IA) sem poder
 * resolvê-lo, e a execução acabaria em `rework_limit` sem dizer o que fazer. O problema passa a valer `block`: o fluxo para na
 * hora (INV-011), com a frase que diz o campo e quem o corrige (o dono, na loja).
 */
const CATALOG_FIELD = /^(title|vendor|product_type|tags\[\d+\])$/;

/** `location` de um achado do Auditor (`title`, `vendor`, `product_type`, `tags[1]`, `benefits/li[2]`...). */
export const isCatalogField = (location: string): boolean => CATALOG_FIELD.test(location);

/** O que o dono faz: o campo é dele, na loja. */
export const CATALOG_FIELD_FIX =
  'Este campo é do produto na loja e o Alfred não o altera: corrija-o na Shopify e repita a execução.';
