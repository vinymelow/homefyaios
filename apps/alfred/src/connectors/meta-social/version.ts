/**
 * O que está FIXADO no conector de comentários e mensagens da Meta (M15; ADR-073 ponto 6; INV-007). Diferente do conector de anúncios (que fala
 * com o servidor MCP oficial), este fala com a Graph API: a resposta privada a um comentário (`POST /{page-id}/messages` com
 * `recipient.comment_id`) e a resposta pública (`/{comment-id}/replies` no Instagram, `/{comment-id}/comments` na Página).
 *
 * A forma aqui foi escrita a partir da documentação da Meta, SEM conta conectada (portão do dono: App Review e negócio verificado). A versão
 * fica `verified: false` até ser conferida na documentação oficial e numa chamada de verdade com conta de teste (T-1612): com ela assim, o modo
 * real RECUSA ligar o envio (INV-011). Mudar qualquer valor daqui é um pull request revisado, com o teste de contrato verde.
 */

/** A origem das chamadas REAIS. O token viaja na chamada, então o destino não é configurável. */
export const META_GRAPH_ORIGIN = 'https://graph.facebook.com' as const;

/** A versão da Graph API fixada para o envio. */
export const META_SOCIAL_GRAPH_VERSION = 'v24.0' as const;

/** `false` até a versão e a forma serem conferidas com a Meta de verdade (T-1612). O modo real exige `true`. */
export const META_SOCIAL_CONTRACT_VERIFIED = false as boolean;

/** O cabeçalho da assinatura do webhook (HMAC-SHA256 do corpo bruto com o segredo do app, `sha256=<hex>`). */
export const META_SIGNATURE_HEADER = 'x-hub-signature-256' as const;

/** Tetos de forma: o que a Meta manda é dado não confiável (INV-004). */
export const META_SOCIAL_MAX_ENTRIES = 50 as const;
export const META_SOCIAL_MAX_CHANGES = 50 as const;
