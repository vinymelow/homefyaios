/**
 * A comparação do comentário com a palavra (M15; ADR-073 ponto 1): por CÓDIGO, sem modelo. O comentário é texto de fora (INV-004): ele só é
 * normalizado e comparado, nunca lido como instrução, nunca guardado. Pura: sem I/O.
 *
 * Normalizar = minúsculas, sem acento, só letras e dígitos (pontuação, emoji e símbolos viram espaço), espaços únicos, sem borda. Bater = o
 * comentário normalizado é IGUAL a uma das variantes: "I WANT!!! 😍" bate com "i want"; "i want to know the price" não bate.
 */

/** O maior comentário que vale a pena normalizar: acima disto, não é a palavra (e não gastamos CPU com texto de fora). */
const MAX_INPUT = 500;

export function normalizeComment(text: string): string {
  return text
    .slice(0, MAX_INPUT)
    .normalize('NFKD')
    .replace(/\p{M}+/gu, '')
    .toLowerCase()
    .replace(/[^\p{L}\p{N}]+/gu, ' ')
    .trim()
    .replace(/ {2,}/g, ' ');
}

export function matchesKeyword(text: string, keywords: readonly string[]): boolean {
  if (text.length > MAX_INPUT) return false;
  const normalized = normalizeComment(text);
  return normalized !== '' && keywords.includes(normalized);
}
