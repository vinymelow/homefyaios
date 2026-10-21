/**
 * O que está FIXADO no conector da Meta (M6, ADR-047 ponto 3; INV-007). A Meta é lida e escrita pelo servidor MCP oficial
 * (`https://mcp.facebook.com/ads`, Streamable HTTP, JSON-RPC 2.0); o Alfred chama ferramentas POR NOME, com argumentos montados por
 * código, e nenhum modelo escolhe ferramenta. A credencial de leitura vive no scheduler e a de escrita só no executor (INV-001).
 *
 * A forma aqui foi escrita A PARTIR DA DOCUMENTAÇÃO: o repositório ainda não tem token nem conta da Meta (portão P1 do dono), então hoje o
 * cliente fala com o falso de rede. O NOME e o esquema exatos das ferramentas só se provam quando o dono conectar a conta; até lá o
 * `tools.lock.json` nasce com `verified: false` e o modo real recusa ligar as escritas com ele (ADR-047 ponto 3). Mudar qualquer valor
 * daqui é um pull request revisado, com o teste de contrato verde contra a forma nova.
 */

/** A origem das chamadas REAIS. O token viaja num cabeçalho, então o destino não pode ser configurável por engano. */
export const META_MCP_ORIGIN = 'https://mcp.facebook.com' as const;
/** O único caminho do servidor MCP (um endpoint só, `POST`). */
export const META_MCP_PATH = '/ads' as const;

/** A versão do protocolo MCP que o cliente fala (fixada; o servidor que não a entende recusa o `initialize`). */
export const META_MCP_PROTOCOL_VERSION = '2025-06-18' as const;
export const META_MCP_CLIENT = { name: 'homefy-alfred', version: '0.6.0' } as const;

/** Quando a forma foi escrita a partir da documentação. */
export const META_CONTRACT_DATE = '2026-10' as const;

/** Os tokens que o falso confere: constantes claramente falsas, que nunca abrem a Meta de verdade (INV-013). */
export const FAKE_META_READER_TOKEN = 'fake-meta-read-token-example-not-real' as const;
export const FAKE_META_WRITER_TOKEN = 'fake-meta-write-token-example-not-real' as const;

/** Tetos de forma: a resposta da plataforma é dado não confiável (INV-004), então entra clipada e nunca sem limite. */
export const META_MAX_ROWS = 5000 as const;
export const META_MAX_TEXT = 400 as const;
export const META_MAX_ID = 64 as const;
