/**
 * A biblioteca de ativos (M5b, T-530; ADR-046 ponto 7; G-162): tudo o que os agentes produziram, num lugar só e SÓ PARA LER: as
 * páginas (cada versão do HTML do A4, como código e como preview), as imagens (T-538) e os vídeos (M5). Download pelo proxy da API;
 * o navegador nunca vê o endereço do R2 nem uma URL assinada.
 *
 * INV-004: o HTML de uma página é dado não confiável. Ele só sai daqui JÁ passado pelo sanitizador (G-44) e só é mostrado como texto
 * ou dentro de um `iframe sandbox=""` sem script. Nada aqui é instrução.
 */
import { z } from 'zod';
import { IsoDateTime, MicroUsd, Uuid } from '../primitives';

const strict = z.strictObject;

export const LIBRARY_TYPES = ['page', 'image', 'video'] as const;
export const LibraryType = z.enum(LIBRARY_TYPES);
export type LibraryType = z.infer<typeof LibraryType>;

export const LIBRARY_DEFAULT_LIMIT = 100;
export const LIBRARY_MAX_LIMIT = 200;

/** `GET /api/library`: sem filtro traz os três tipos, do mais novo ao mais antigo. */
export const LibraryQuery = strict({
  type: LibraryType.optional(),
  product: Uuid.optional(),
  limit: z.coerce.number().int().min(1).max(LIBRARY_MAX_LIMIT).default(LIBRARY_DEFAULT_LIMIT),
});
export type LibraryQuery = z.infer<typeof LibraryQuery>;

const Common = {
  id: Uuid,
  productId: Uuid,
  productTitle: z.string(),
  createdAt: IsoDateTime,
  /** `true` quando quem produziu rodou em modo falso (sem modelo nem provedor de verdade): a tela diz "simulado". */
  simulated: z.boolean(),
};

/** Uma versão do HTML da página de um produto (o `descriptionHtml` do A4). `id` é o id do artefato. */
export const LibraryPageItem = strict({
  kind: z.literal('page'),
  ...Common,
  version: z.number().int().min(1),
  status: z.string(),
  /** Tamanho do HTML, em bytes. */
  bytes: z.number().int().min(0),
});

/** Um vídeo de anúncio (M5). `id` é o id do criativo; o arquivo sai pelo proxy `/api/creatives/:id/media`. */
export const LibraryVideoItem = strict({
  kind: z.literal('video'),
  ...Common,
  name: z.string(),
  status: z.string(),
  /** Tem arquivo para tocar e baixar? Um vídeo que falhou ou ainda não foi gerado não tem. */
  hasMedia: z.boolean(),
  bytes: z.number().int().min(0).nullable(),
  /** Gerado por IA (o rótulo de divulgação segue o modo de produção). */
  aiGenerated: z.boolean(),
});

/** Uma imagem, um infográfico ou um GIF da página (T-538). `id` é o id do ativo; o arquivo sai pelo proxy dos ativos. */
export const LibraryImageItem = strict({
  kind: z.literal('image'),
  ...Common,
  name: z.string(),
  /** O item do roteiro visual (`v1`, `v2`…). */
  slot: z.string(),
  assetKind: z.enum(['image', 'infographic', 'gif']),
  /** Como o ativo nasceu: do fornecedor, editado ou gerado por IA. */
  provenance: z.enum(['authentic', 'edited', 'ai_generated']),
  status: z.string(),
  mime: z.string(),
  bytes: z.number().int().min(0),
  width: z.number().int().min(1),
  height: z.number().int().min(1),
  alt: z.string(),
  /** O que custou, em micro-dólares inteiros (INV-010). */
  costUsdMicros: MicroUsd.nullable(),
});

export const LibraryItem = z.discriminatedUnion('kind', [
  LibraryPageItem,
  LibraryVideoItem,
  LibraryImageItem,
]);
export type LibraryItem = z.infer<typeof LibraryItem>;

export const LibraryListResponse = strict({
  items: z.array(LibraryItem),
  /** Quantos há de cada tipo (sem o filtro de tipo), para as abas. */
  counts: strict({
    page: z.number().int().min(0),
    image: z.number().int().min(0),
    video: z.number().int().min(0),
  }),
});
export type LibraryListResponse = z.infer<typeof LibraryListResponse>;

/** `GET /api/library/pages/:id`: o HTML da página para o código e para o preview, sempre sanitizado. */
export const LibraryPageDetail = strict({
  ...Common,
  version: z.number().int().min(1),
  status: z.string(),
  /** O HTML sanitizado: é o que o código mostra e o que vai no `srcdoc` do preview isolado. */
  html: z.string(),
  bytes: z.number().int().min(0),
  /** O nome do arquivo no download (`{produto}_pagina_v{n}.html`). */
  filename: z.string(),
});
export type LibraryPageDetail = z.infer<typeof LibraryPageDetail>;
