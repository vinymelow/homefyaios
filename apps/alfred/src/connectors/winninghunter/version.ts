/**
 * O que está FIXADO no conector do WinningHunter (M5a, ADR-044 §4; INV-007). O WinningHunter é a fonte de descoberta: o A1 (modo
 * descoberta) e o A2 (concorrentes) buscam produtos e anúncios por ele, e os dois SÓ com `search` e `check_credits` (D-05). A
 * credencial vive só no cofre e só no processo dos agentes (INV-001).
 *
 * A forma aqui foi escrita A PARTIR DA DOCUMENTAÇÃO: o repositório ainda não tem credencial do WinningHunter, então hoje o cliente
 * fala com o falso de rede, não com a conta de verdade. O nome e a forma exatos das ferramentas de busca só se provam quando o dono
 * conectar a conta (P-05, portão do dono); o teste de contrato diz onde a forma divergir. Mudar qualquer valor daqui é um pull
 * request revisado, com o teste de contrato verde contra a forma nova.
 */

/** A origem das chamadas REAIS. A chave viaja num cabeçalho, então o destino não pode ser configurável por engano. */
export const WINNINGHUNTER_API_ORIGIN = 'https://api.winninghunter.com' as const;

/** As DUAS únicas rotas que o conector chama (D-05: só busca e crédito; `get_ad_transcript` e `brief_competitor` ficam de fora). */
export const WH_SEARCH_PATH = '/v1/search' as const;
export const WH_CREDITS_PATH = '/v1/credits' as const;

/** O cabeçalho da credencial de leitura. */
export const WH_API_KEY_HEADER = 'X-API-Key' as const;

/** Quando a forma foi escrita a partir da documentação (mudar exige nova fixture/forma e novo teste de contrato). */
export const WINNINGHUNTER_CONTRACT_DATE = '2026-10' as const;

/** Os tipos de busca que o conector conhece (D-06: o TikTok vem só do que o WinningHunter já traz). */
export const WH_SEARCH_KINDS = ['product', 'facebook_ad', 'tiktok_ad', 'shopify_store'] as const;
export type WinningHunterSearchKind = (typeof WH_SEARCH_KINDS)[number];

/** Tetos de forma: o conteúdo da fonte é dado não confiável (INV-004), então entra clipado e nunca sem limite. */
export const WH_MAX_RESULTS = 50 as const;
export const WH_MAX_TEXT = 500 as const;
export const WH_MAX_URL = 2000 as const;

/** A chave que o falso confere: uma constante claramente falsa, que nunca abre o WinningHunter de verdade (INV-013). */
export const FAKE_WINNINGHUNTER_API_KEY = 'fake-winninghunter-key-example-not-real' as const;
