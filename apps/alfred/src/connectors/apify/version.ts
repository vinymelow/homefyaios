/**
 * A Apify (coleta de dados públicos pelo A2; IMPLEMENTATION.md §10.7; INV-007). A API leva a versão na URL: o Alfred fala SÓ a `v2`, e o único
 * caminho que ele chama fora dos atores é `GET /v2/users/me` (o "testar conexão" do cofre, M11 T-1116), que confere o token sem rodar nada nem
 * gastar crédito. A forma da resposta está fixada em `account.ts` e numa fixture escrita a partir da documentação (a primeira conferência
 * contra a conta de verdade é do dono, como na Ultravox).
 */
export const APIFY_API_ORIGIN = 'https://api.apify.com' as const;
export const APIFY_API_VERSION = 'v2' as const;
export const APIFY_USER_PATH = `/${APIFY_API_VERSION}/users/me` as const;
export const APIFY_CONTRACT_DATE = '2026-10' as const;
