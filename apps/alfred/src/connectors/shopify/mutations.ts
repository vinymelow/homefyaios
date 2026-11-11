/**
 * Os DOIS documentos de escrita do conector da Shopify: atualizar a descrição e o SEO de um produto (ADR-036, ponto 8) e criar
 * um produto como RASCUNHO (ADR-059, RECONCILIATION G-202).
 *
 * É contrato (INV-007): o teste `test/connectors/shopify.writer.contract.test.ts` o valida contra o schema da versão fixada
 * (o subconjunto escrito à mão todo dia de trabalho e a introspecção oficial no `shopify-schema.yml`), e o schema zod de
 * `schema.ts` lê exatamente os campos pedidos aqui. Mudou um campo? Mude os três lugares no mesmo commit.
 *
 * Não existe aqui mutação de tema, arquivo, preço, estoque, mídia, coleção, webhook nem exclusão: "nenhum arquivo de tema
 * alterado" (critério do M3) vale por construção, porque o código não sabe pedir isso à loja.
 */

/**
 * `productUpdate(product: ProductUpdateInput!)`: a entrada leva só `id`, `descriptionHtml` e `seo`. O produto devolvido traz
 * `id` e `updatedAt` apenas: a conferência do que foi gravado é uma RELEITURA independente (token de leitura), não esta
 * resposta.
 */
export const PRODUCT_CONTENT_UPDATE = `
mutation ProductContentUpdate($product: ProductUpdateInput!) {
  productUpdate(product: $product) {
    product { id updatedAt }
    userErrors { field message }
  }
}`;

/**
 * `productCreate(product: ProductCreateInput)` (ADR-059): cria o produto SEMPRE com `status: DRAFT` (o escritor fixa o valor;
 * nenhum chamador o escolhe, INV-006). A entrada leva só `title`, `descriptionHtml`, `seo`, `vendor`, `tags` e `status`: sem
 * preço, variante, estoque, mídia, canal de venda ou tema. O produto devolvido traz `id`, `handle`, `status` e `updatedAt`; a
 * conferência é uma RELEITURA independente.
 *
 * Limite honesto: a forma foi escrita a partir da documentação da versão fixada e do subconjunto de `fake/sdl.ts`; nunca foi
 * chamada contra a Shopify de verdade (ADR-059, "o que não está provado"). O teste de contrato contra a introspecção oficial
 * (`SHOPIFY_SCHEMA_FILE`) é quem acusa um campo errado.
 */
export const PRODUCT_DRAFT_CREATE = `
mutation ProductDraftCreate($product: ProductCreateInput!) {
  productCreate(product: $product) {
    product { id handle status updatedAt }
    userErrors { field message }
  }
}`;

export const ALL_MUTATIONS = { PRODUCT_CONTENT_UPDATE, PRODUCT_DRAFT_CREATE } as const;

/** Custo estimado para o controle de balde: 10 de base de toda mutação, mais os campos devolvidos, com folga. */
export const PRODUCT_CONTENT_UPDATE_COST = 20;
/** O mesmo para a criação do rascunho. */
export const PRODUCT_DRAFT_CREATE_COST = 20;
