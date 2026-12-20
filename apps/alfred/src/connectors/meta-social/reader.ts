/**
 * O conector de LEITURA dos posts publicados (ADR-074). O dono publica pelo ClickUp (ou pelo Business Suite, ou pelo celular); este leitor só lista
 * os posts mais recentes da Página e da conta do Instagram, para o Jarvis mostrar e o dono escolher o produto de cada um sem colar id.
 *
 *  - Instagram: `GET /{ig}/media?fields=id,caption,media_type,media_product_type,permalink,timestamp`;
 *  - Página: `GET /{página}/published_posts?fields=id,message,permalink_url,created_time,status_type`.
 *
 * Usa o token SÓ de leitura da Página (`META_PAGE_TOKEN_READ`, no agendador): nenhuma chamada daqui publica, comenta ou manda mensagem (INV-001).
 * O que a Meta devolve é dado de fora (INV-004): o id e a data passam por formato fechado, o link só se for do Instagram ou do Facebook, e a
 * legenda vira um trecho curto sem caracteres de controle, que só é MOSTRADO ao dono.
 */
import {
  SOCIAL_CAPTION_MAX,
  type SocialMediaKind,
  type SocialPlatform,
} from '@homefy/contracts/social';
import { z } from 'zod';
import { MetaSocialError } from './errors';
import { DEFAULT_TIMEOUT_MS, graphCall, META_ID, refusal, type FetchApi } from './graph';
import { GRAPH_API_ORIGIN } from './version';

export interface PublishedPost {
  platform: SocialPlatform;
  postId: string;
  permalink: string | null;
  caption: string;
  mediaKind: SocialMediaKind;
  publishedAt: Date;
}

export interface MetaPostsReader {
  readonly mode: 'fake' | 'real';
  /** Os posts mais recentes das duas contas, até `perPlatform` de cada. */
  listRecentPosts(perPlatform: number): Promise<PublishedPost[]>;
  /** O "testar conexão" (ADR-053): lê o id da Página com o token de leitura. */
  checkPage(): Promise<void>;
}

export interface MetaPostsReaderOptions {
  mode: 'fake' | 'real';
  /** O token SÓ de leitura da Página. Contém segredo: nunca registrar. */
  pageToken: string;
  pageId: string;
  igUserId: string;
  origin?: string;
  timeoutMs?: number;
  fetch?: FetchApi;
}

const MAX_PER_PLATFORM = 50;
const UNAUTHORIZED = 'A Meta recusou o token de leitura da Página (vencido ou sem permissão).';

const IgMedia = z.looseObject({
  id: z.string(),
  caption: z.string().optional(),
  media_type: z.string().optional(),
  media_product_type: z.string().optional(),
  permalink: z.string().optional(),
  timestamp: z.string(),
});
const PagePost = z.looseObject({
  id: z.string(),
  message: z.string().optional(),
  permalink_url: z.string().optional(),
  created_time: z.string(),
  status_type: z.string().optional(),
});
const ListOf = <T extends z.ZodType>(item: T) => z.looseObject({ data: z.array(item) });

/** A Meta escreve `+0000`; o `Date` quer `+00:00`. */
function parseMetaTime(raw: string): Date | null {
  const iso = raw.replace(/([+-]\d{2})(\d{2})$/, '$1:$2');
  const date = new Date(iso);
  return Number.isNaN(date.getTime()) ? null : date;
}

/** Só links públicos do Instagram ou do Facebook; qualquer outro vira `null`. */
function safePermalink(raw: string | undefined): string | null {
  if (raw === undefined || raw.length > 500) return null;
  try {
    const url = new URL(raw);
    const host = url.hostname.toLowerCase();
    const ok =
      url.protocol === 'https:' &&
      (host === 'www.instagram.com' ||
        host === 'instagram.com' ||
        host === 'www.facebook.com' ||
        host === 'facebook.com' ||
        host === 'm.facebook.com');
    return ok ? url.toString() : null;
  } catch {
    return null;
  }
}

/** Caracteres de controle (C0, C1) e invisíveis (largura zero, direção, BOM). */
const INVISIBLE = new RegExp(
  // eslint-disable-next-line no-control-regex -- de propósito: tira caracteres de controle de um texto de fora (INV-004)
  '[\\u0000-\\u001f\\u007f-\\u009f\\u200b-\\u200f\\u202a-\\u202e\\u2060-\\u2069\\ufeff]',
  'g',
);

/** O começo da legenda: sem caracteres de controle nem invisíveis, espaços juntos, no máximo `SOCIAL_CAPTION_MAX` caracteres. */
export function captionExcerpt(raw: string | undefined): string {
  if (raw === undefined) return '';
  const clean = raw.replace(INVISIBLE, ' ');
  const text = clean.replace(/\s+/g, ' ').trim();
  const chars = [...text];
  return chars.length <= SOCIAL_CAPTION_MAX
    ? text
    : `${chars
        .slice(0, SOCIAL_CAPTION_MAX - 1)
        .join('')
        .trimEnd()}…`;
}

function igKind(mediaType: string | undefined, product: string | undefined): SocialMediaKind {
  if (product === 'REELS') return 'reel';
  if (mediaType === 'VIDEO') return 'video';
  if (mediaType === 'CAROUSEL_ALBUM') return 'carousel';
  return 'image';
}

function pageKind(statusType: string | undefined): SocialMediaKind {
  if (statusType === undefined) return 'text';
  if (statusType.includes('video')) return 'video';
  if (statusType.includes('photo')) return 'image';
  return 'text';
}

export function createMetaPostsReader(options: MetaPostsReaderOptions): MetaPostsReader {
  for (const [name, id] of [
    ['pageId', options.pageId],
    ['igUserId', options.igUserId],
  ] as const) {
    if (!META_ID.test(id)) throw new Error(`meta-social: ${name} inválido`);
  }
  const client = {
    origin: options.origin ?? GRAPH_API_ORIGIN,
    token: options.pageToken,
    timeoutMs: options.timeoutMs ?? DEFAULT_TIMEOUT_MS,
    fetch: options.fetch ?? ((url: string, init: RequestInit) => fetch(url, init)),
  };

  async function list<T extends z.ZodType>(path: string, item: T): Promise<z.infer<T>[]> {
    const { response, json } = await graphCall(client, path, { method: 'GET' });
    if (!response.ok) {
      throw refusal(response.status, json, {
        unauthorized: UNAUTHORIZED,
        rejected: 'A Meta não devolveu os posts (a conta pode não estar ligada à Página).',
      });
    }
    const parsed = ListOf(item).safeParse(json);
    if (!parsed.success) {
      throw new MetaSocialError('bad_response', 'A Meta respondeu num formato inesperado.', {
        status: response.status,
      });
    }
    return parsed.data.data as z.infer<T>[];
  }

  return {
    mode: options.mode,
    async listRecentPosts(perPlatform) {
      const limit = Math.max(1, Math.min(MAX_PER_PLATFORM, Math.trunc(perPlatform)));
      const [media, posts] = await Promise.all([
        list(
          `${options.igUserId}/media?fields=id,caption,media_type,media_product_type,permalink,timestamp&limit=${String(limit)}`,
          IgMedia,
        ),
        list(
          `${options.pageId}/published_posts?fields=id,message,permalink_url,created_time,status_type&limit=${String(limit)}`,
          PagePost,
        ),
      ]);
      const out: PublishedPost[] = [];
      for (const m of media) {
        const publishedAt = parseMetaTime(m.timestamp);
        if (!META_ID.test(m.id) || publishedAt === null) continue;
        out.push({
          platform: 'instagram',
          postId: m.id,
          permalink: safePermalink(m.permalink),
          caption: captionExcerpt(m.caption),
          mediaKind: igKind(m.media_type, m.media_product_type),
          publishedAt,
        });
      }
      for (const p of posts) {
        const publishedAt = parseMetaTime(p.created_time);
        if (!META_ID.test(p.id) || publishedAt === null) continue;
        out.push({
          platform: 'facebook',
          postId: p.id,
          permalink: safePermalink(p.permalink_url),
          caption: captionExcerpt(p.message),
          mediaKind: pageKind(p.status_type),
          publishedAt,
        });
      }
      return out;
    },
    async checkPage() {
      const { response, json } = await graphCall(client, `${options.pageId}?fields=id`, {
        method: 'GET',
      });
      if (!response.ok) {
        throw refusal(response.status, json, {
          unauthorized: UNAUTHORIZED,
          rejected: 'A Meta não reconheceu a Página com este token.',
        });
      }
    },
  };
}
