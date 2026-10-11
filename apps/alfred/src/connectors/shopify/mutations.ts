/**
 * O ÚNICO documento de escrita do conector da Shopify (ADR-036, ponto 8): atualizar a descrição e o SEO de um produto.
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

export const ALL_MUTATIONS = { PRODUCT_CONTENT_UPDATE } as const;

/** Custo estimado para o controle de balde: 10 de base de toda mutação, mais os campos devolvidos, com folga. */
export const PRODUCT_CONTENT_UPDATE_COST = 20;
