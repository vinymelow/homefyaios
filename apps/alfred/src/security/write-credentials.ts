/**
 * INV-001 — Credenciais de ESCRITA (Shopify, Meta, TikTok, Klaviyo, Evolution, vídeo, R2) existem só no processo
 * `alfred-executor`. Por convenção do projeto, o nome da variável termina em `_WRITE` (IMPLEMENTATION.md §4.3).
 * Qualquer outro processo (api, agentes, agendador) que enxergue uma delas no ambiente NÃO SOBE: um erro de
 * montagem do Compose vira falha de boot, não vazamento silencioso.
 */
const WRITE_CREDENTIAL = /_WRITE$/i;

/** Nomes (nunca valores) das variáveis de escrita presentes e preenchidas no ambiente. */
export function findWriteCredentials(env: Readonly<Record<string, string | undefined>>): string[] {
  return Object.entries(env)
    .filter(
      ([name, value]) => WRITE_CREDENTIAL.test(name) && value !== undefined && value.trim() !== '',
    )
    .map(([name]) => name)
    .sort();
}
