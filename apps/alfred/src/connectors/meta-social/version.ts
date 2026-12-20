/**
 * A versão da Graph API da Meta que o conector do comentário → direct fala (INV-007; ADR-073 ponto 5): a **v26.0**, a mais recente citada pelos
 * projetos que já usam a resposta privada (estudo `docs/estudos/comentario-para-direct.md` §3). A documentação da Meta não pôde ser lida deste
 * ambiente: as fixtures de `apps/alfred/test/fixtures/meta-social` foram escritas a partir dos formatos públicos, e a primeira mensagem real é a
 * prova do contrato (portão do dono no M15).
 */
export const GRAPH_API_VERSION = 'v26.0' as const;
export const GRAPH_API_ORIGIN = 'https://graph.facebook.com' as const;

/** O cabeçalho da assinatura de cada entrega do webhook: `sha256=<hex>` do corpo bruto com o segredo do app. */
export const META_SIGNATURE_HEADER = 'x-hub-signature-256' as const;
