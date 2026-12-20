/**
 * Comentário → direct (M15; ADR-073): quem comenta a palavra de `knowledge/ops/social.yaml` ("I want") num post do Instagram ou da Página do Facebook
 * recebe no direct o link do produto DAQUELE post. Aqui moram os nomes que o banco, a política, o executor e o Jarvis compartilham.
 *
 * O texto do comentário e quem comentou NUNCA entram em contrato nenhum (INV-004, §16.2): só os ids que a Meta usa para responder.
 */
import { z } from 'zod';
import { IsoDateTime, Uuid } from './primitives';

export const SOCIAL_PLATFORMS = ['instagram', 'facebook'] as const;
export const SocialPlatform = z.enum(SOCIAL_PLATFORMS);
export type SocialPlatform = z.infer<typeof SocialPlatform>;

/**
 * Um id da Meta (post, mídia, comentário, anúncio): dígitos, e no Facebook `<página>_<post>`. Fechado de propósito: vai em caminho de URL e em
 * consulta, e nada que a Meta mande fora disso é aceito.
 */
export const MetaObjectId = z.string().regex(/^[0-9]{1,32}(_[0-9]{1,32})?$/, 'id da Meta inválido');
export type MetaObjectId = z.infer<typeof MetaObjectId>;

/** De onde veio o produto de um comentário: a ligação do dono (`post`) ou o anúncio que o X2 criou (`ad`). */
export const SOCIAL_LINK_SOURCES = ['post', 'ad'] as const;
export const SocialLinkSource = z.enum(SOCIAL_LINK_SOURCES);
export type SocialLinkSource = z.infer<typeof SocialLinkSource>;

// --- API do Jarvis (`/api/social/*`) ------------------------------------------------------------------------------------

/** O dono liga um post a um produto. Ligar de novo o mesmo post troca o produto (e reativa). */
export const SocialLinkRequest = z.strictObject({
  platform: SocialPlatform,
  postId: MetaObjectId,
  productId: Uuid,
});
export type SocialLinkRequest = z.infer<typeof SocialLinkRequest>;

export const SocialLinkView = z.strictObject({
  id: Uuid,
  platform: SocialPlatform,
  postId: MetaObjectId,
  productId: Uuid,
  productTitle: z.string(),
  /** O produto pode receber link: ativo na loja e com `handle`. Falso: os comentários esperam. */
  productLive: z.boolean(),
  active: z.boolean(),
  /** Comentários "I want" deste post e quantos já receberam o link. */
  comments: z.number().int().min(0),
  replied: z.number().int().min(0),
  updatedAt: IsoDateTime,
});
export type SocialLinkView = z.infer<typeof SocialLinkView>;

/** Um post que recebeu "I want" e ainda não tem produto (nem ligação ativa, nem anúncio conhecido). */
export const SocialUnlinkedPost = z.strictObject({
  platform: SocialPlatform,
  postId: MetaObjectId,
  /** Comentários que ainda podem receber o link (dentro do prazo da Meta). */
  waiting: z.number().int().min(0),
  lastCommentAt: IsoDateTime,
});
export type SocialUnlinkedPost = z.infer<typeof SocialUnlinkedPost>;

/** O tipo do post publicado, como a Meta diz (ADR-074). */
export const SOCIAL_MEDIA_KINDS = ['reel', 'video', 'image', 'carousel', 'text'] as const;
export const SocialMediaKind = z.enum(SOCIAL_MEDIA_KINDS);
export type SocialMediaKind = z.infer<typeof SocialMediaKind>;

/** O começo da legenda guardado para o dono reconhecer o post. É dado de fora (INV-004): só é mostrado, nunca lido por agente. */
export const SOCIAL_CAPTION_MAX = 200;

/**
 * Um post publicado na Página ou no Instagram (ADR-074): o agendador lê os mais recentes com o token SÓ de leitura, venha de onde vier a publicação
 * (ClickUp, Business Suite, celular). O dono escolhe o produto de cada um na lista, sem colar id.
 */
export const SocialPostView = z.strictObject({
  platform: SocialPlatform,
  postId: MetaObjectId,
  /** O endereço público do post (abre no Instagram ou no Facebook). */
  permalink: z.url().nullable(),
  caption: z.string().max(SOCIAL_CAPTION_MAX),
  mediaKind: SocialMediaKind,
  publishedAt: IsoDateTime,
  /** A ligação deste post (ativa ou desligada), ou `null` se nunca foi ligado. */
  link: z
    .strictObject({
      id: Uuid,
      productId: Uuid,
      productTitle: z.string(),
      productLive: z.boolean(),
      active: z.boolean(),
    })
    .nullable(),
  /** Comentários com a palavra e quantos já receberam o link. */
  comments: z.number().int().min(0),
  replied: z.number().int().min(0),
});
export type SocialPostView = z.infer<typeof SocialPostView>;

/** Se o agendador está lendo os posts (`process_integrations`), e quando leu pela última vez. */
export const SocialPostsSync = z.strictObject({
  state: z.enum(['on', 'off', 'unknown']),
  /** O que falta em Conexões quando está desligado (`serviço.campo`). */
  missing: z.array(z.string()),
  syncedAt: IsoDateTime.nullable(),
  /** O último "Atualizar agora" do dono. */
  requestedAt: IsoDateTime.nullable(),
});
export type SocialPostsSync = z.infer<typeof SocialPostsSync>;

export const SocialPostsRefreshed = z.strictObject({ requestedAt: IsoDateTime });
export type SocialPostsRefreshed = z.infer<typeof SocialPostsRefreshed>;

export const SocialOverview = z.strictObject({
  /** As palavras que valem (de `social.yaml`), para a tela mostrar. */
  keywords: z.array(z.string()),
  /** Os posts publicados mais recentes, do mais novo ao mais antigo (ADR-074). */
  posts: z.array(SocialPostView),
  postsSync: SocialPostsSync,
  links: z.array(SocialLinkView),
  unlinked: z.array(SocialUnlinkedPost),
  /** Respostas enviadas nas últimas 24 h e o teto do dia. */
  sentLast24h: z.number().int().min(0),
  dailyCap: z.number().int().min(0),
});
export type SocialOverview = z.infer<typeof SocialOverview>;

export const SocialLinkSaved = z.strictObject({
  link: SocialLinkView,
  /** Comentários deste post que vão receber o link agora (os que ainda estão no prazo). */
  willReply: z.number().int().min(0),
});
export type SocialLinkSaved = z.infer<typeof SocialLinkSaved>;
