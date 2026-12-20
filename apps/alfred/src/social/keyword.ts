/**
 * A comparação do comentário com as palavras de `social.yaml` (M15; ADR-073). Código puro e determinístico, nunca um modelo: o comentário é dado
 * NÃO confiável (INV-004) e só se pergunta "contém a frase?". O texto não sai daqui: quem chama guarda só o sim ou o não.
 *
 * Normalizar: NFKD, sem marcas de acento, minúsculas, tudo que não é letra ou dígito vira espaço, espaços juntados. "I WANT!!! 😍" → "i want".
 */
const MAX_COMMENT_CHARS = 2_200; // o limite de um comentário no Instagram; o que passar disso não é lido

export function normalizeComment(text: string): string {
  return text
    .slice(0, MAX_COMMENT_CHARS)
    .normalize('NFKD')
    .replace(/\p{M}+/gu, '')
    .toLowerCase()
    .replace(/[^\p{L}\p{N}]+/gu, ' ')
    .trim()
    .replace(/\s+/g, ' ');
}

/** Casa se o comentário contém UMA das frases inteiras ("i want" casa "yes i want it", não "iwant" nem "i wanted"). */
export function matchesKeyword(text: string, keywords: readonly string[]): boolean {
  const padded = ` ${normalizeComment(text)} `;
  return keywords.some((k) => k !== '' && padded.includes(` ${k} `));
}
