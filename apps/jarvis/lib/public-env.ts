/**
 * Variáveis de ambiente que o NAVEGADOR pode receber (INV-008). Lista FECHADA: o Next só embute no bundle o que
 * começa com `NEXT_PUBLIC_`, e `test/public-env.test.ts` falha se aparecer no código uma `NEXT_PUBLIC_*` que não
 * esteja aqui. Hoje não há nenhuma: a API está na mesma origem e o Jarvis não precisa de configuração no navegador.
 * Segredos e endereços internos (`ALFRED_INTERNAL_URL`) existem só no servidor do Next.
 */
export const PUBLIC_ENV_ALLOWLIST: readonly string[] = [];
