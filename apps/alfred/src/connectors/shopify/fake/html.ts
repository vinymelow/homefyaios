/**
 * O que a Shopify FALSA faz com o HTML que recebe numa escrita, porque a de verdade também mexe nele (RECONCILIATION G-67):
 *  - reformata: unifica as quebras de linha, apara o fim das linhas e as pontas do texto (a Shopify nunca devolve o HTML
 *    byte a byte), de modo que a verificação do executor (que compara o texto NORMALIZADO) é exercitada de verdade;
 *  - deriva o texto puro (`description`) tirando as tags, que é o que o espelho usa para saber se "tem texto".
 * Como a Shopify real reformata é conferido na dev store (T-302, portão do dono); aqui é só o suficiente para que um
 * executor que comparasse byte a byte falhasse nos testes.
 */

export function reformatHtml(html: string): string {
  return html
    .replace(/\r\n?/g, '\n')
    .replace(/[ \t]+\n/g, '\n')
    .trim();
}

const ENTITIES: Readonly<Record<string, string>> = {
  '&nbsp;': ' ',
  '&amp;': '&',
  '&lt;': '<',
  '&gt;': '>',
  '&quot;': '"',
  '&#39;': "'",
};

export function htmlToText(html: string): string {
  return html
    .replace(/<(script|style)[^>]*>[\s\S]*?<\/\1>/gi, ' ')
    .replace(/<[^>]*>/g, ' ')
    .replace(/&(?:nbsp|amp|lt|gt|quot|#39);/g, (entity) => ENTITIES[entity] ?? entity)
    .replace(/\s+/g, ' ')
    .trim();
}
