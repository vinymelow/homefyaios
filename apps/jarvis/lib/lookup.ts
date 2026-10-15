/**
 * O texto de uma chave numa tabela de rótulos, ou a própria chave quando a tabela não a conhece. Só vale chave PRÓPRIA da
 * tabela: `Record<string, string>[chave]` também acha o que um objeto herda (`constructor`, `toString`...), e um código vindo de
 * fora (uma falha de uma versão mais nova do executor, uma seção que um agente escreveu) não pode virar uma função na tela.
 */
export function labelOf(table: Readonly<Record<string, string>>, key: string): string {
  return Object.hasOwn(table, key) ? (table[key] as string) : key;
}
