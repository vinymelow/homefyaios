/**
 * Comentário `I WANT` vira DM com o link do produto (M15; ADR-073; RECONCILIATION G-242): os contratos partilhados pela API, pelo executor X6 e
 * pelo Jarvis. O comentário é texto de fora (INV-004): nada daqui carrega o texto nem o nome de quem comentou; só ids, um hash e o resultado.
 * Uso: `import { SocialPlatform } from '@homefy/contracts/social'`.
 */
import { z } from 'zod';
import { IsoDateTime, Uuid } from './primitives';

const strict = z.strictObject;

/** Onde o post vive. Instagram (conta Profissional ligada à Página) e a Página do Facebook (ADR-073, Contexto). */
export const SOCIAL_PLATFORMS = ['instagram', 'facebook'] as const;
export const SocialPlatform = z.enum(SOCIAL_PLATFORMS);
export type SocialPlatform = z.infer<typeof SocialPlatform>;

/**
 * Um id da Meta (post, comentário, mensagem): dígitos, com um `_` no meio nos ids de post e de comentário da Página (`<página>_<post>`). Texto
 * de fora, então a forma é fechada e curta.
 */
export const MetaObjectId = z.string().regex(/^[0-9]{1,40}(_[0-9]{1,40})?$/, 'id da Meta inválido');
export type MetaObjectId = z.infer<typeof MetaObjectId>;

/**
 * O código curto do Reel no link do Instagram (`instagram.com/reel/<código>/`, `/p/<código>/`; G-243). NÃO é o id da Graph API: o X6 acha o id
 * na conta (`/<ig-user-id>/media`, campo `shortcode`) quando o cartão é aprovado. Texto do dono, mas forma fechada e curta.
 */
export const IgShortcode = z.string().regex(/^[A-Za-z0-9_-]{5,64}$/, 'código do post inválido');
export type IgShortcode = z.infer<typeof IgShortcode>;

/** O hash de quem comentou (sha-256 em hex, com o prefixo `h:`): só para deduplicar; nunca o nome nem o @ (ADR-073 ponto 3; §16.2). */
export const CommenterHash = z.string().regex(/^h:[0-9a-f]{64}$/);

/** Um link do catálogo com a UTM do calendário (`docs/runbooks/calendario-reels-i-want.md`): https, curto. Nunca vem do comentário. */
export const SocialProductLink = z.url({ protocol: /^https$/ }).max(400);

/**
 * Por que uma DM não saiu (`social.dm.skipped`; ADR-073 ponto 5). O padrão seguro é parar (INV-011):
 *  - `no_link`: o post não tem ligação aprovada ativa;
 *  - `too_old`: o comentário passou da janela (`window_days`, nunca mais de 7);
 *  - `daily_cap`: o teto de DMs do dia foi atingido;
 *  - `credential_missing`: o token de envio não está no cofre;
 *  - `meta_rejected`: a Meta recusou (comentário apagado, janela fechada, permissão);
 *  - `meta_unexpected`: a resposta da Meta fora do contrato (INV-007).
 */
export const SOCIAL_SKIP_REASONS = [
  'no_link',
  'too_old',
  'daily_cap',
  'credential_missing',
  'meta_rejected',
  'meta_unexpected',
] as const;
export const SocialSkipReason = z.enum(SOCIAL_SKIP_REASONS);
export type SocialSkipReason = z.infer<typeof SocialSkipReason>;

/** O estado de uma DM em `social_messages`: gravado ANTES do efeito (`sending`), como no X3. */
export const SOCIAL_MESSAGE_STATUSES = ['sending', 'sent', 'skipped'] as const;
export const SocialMessageStatus = z.enum(SOCIAL_MESSAGE_STATUSES);
export type SocialMessageStatus = z.infer<typeof SocialMessageStatus>;

// --- API (`/api/social`) -------------------------------------------------------------------------------------------------------------

/**
 * O dono pede para ligar um post a um produto (`POST /api/social/links`). O link e a UTM são montados pela API a partir do catálogo; o dono só
 * diz onde está o post e qual é o produto.
 */
export const SocialLinkRequest = strict({
  platform: SocialPlatform,
  /** O id da Meta do post, quando o link o traz (Facebook) ou o dono o cola. Sem ele, vai o `shortcode` (G-243). */
  postId: MetaObjectId.nullable().default(null),
  /** Só Instagram: o código do link do Reel; o X6 acha o id na aprovação (G-243). Exatamente um dos dois. */
  shortcode: IgShortcode.nullable().default(null),
  productId: Uuid,
  /** O `utm_content` do calendário (`browfy_001`). Ausente: `<plataforma>_<id do post>`. */
  utmContent: z
    .string()
    .regex(/^[a-z0-9_]{1,60}$/)
    .nullable()
    .default(null),
  /** O endereço do post, só para o cartão mostrar. Opcional. */
  postUrl: z
    .url({ protocol: /^https$/ })
    .max(400)
    .nullable()
    .default(null),
}).superRefine((value, ctx) => {
  if ((value.postId === null) === (value.shortcode === null)) {
    ctx.addIssue({
      code: 'custom',
      message: 'informe o id do post OU o código do Reel',
      path: ['postId'],
    });
  }
  if (value.shortcode !== null && value.platform !== 'instagram') {
    ctx.addIssue({
      code: 'custom',
      message: 'o código do link só existe no Instagram',
      path: ['shortcode'],
    });
  }
});
export type SocialLinkRequest = z.infer<typeof SocialLinkRequest>;

/** A resposta: o cartão aberto (ou o que já estava aberto para o mesmo post). */
export const SocialLinkRequested = strict({
  proposalId: Uuid,
});
export type SocialLinkRequested = z.infer<typeof SocialLinkRequested>;

/** Os números de um post ligado, para a tela Social (T-1609). Sem dados = `0` só quando contado; ninguém inventa. */
export const SocialPostView = strict({
  linkId: Uuid,
  platform: SocialPlatform,
  postId: MetaObjectId,
  productId: Uuid,
  productTitle: z.string().max(300),
  link: SocialProductLink,
  linkedAt: IsoDateTime,
  unlinkedAt: IsoDateTime.nullable(),
  matched: z.number().int().min(0),
  sent: z.number().int().min(0),
  skipped: z.number().int().min(0),
  /** Os motivos das DMs puladas, contados. */
  skippedBy: z.partialRecord(SocialSkipReason, z.number().int().min(1)),
});
export type SocialPostView = z.infer<typeof SocialPostView>;

export const SocialPostsResponse = strict({
  posts: z.array(SocialPostView).max(500),
  /** DMs enviadas hoje (fuso do dono) e o teto de `social.yaml`. */
  sentToday: z.number().int().min(0),
  dailyCap: z.number().int().min(1),
});
export type SocialPostsResponse = z.infer<typeof SocialPostsResponse>;
