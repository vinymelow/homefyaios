'use client';

/**
 * A tela Social (M15; ADR-073; T-1609): os posts ligados a um produto, o que os comentários `I WANT` deram (DMs enviadas e puladas, com o
 * motivo) e o pedido "Ligar post", que abre o cartão `social.link_post` (POL-SOCIAL-001: o dono aprova). Quem grava a ligação e quem manda a
 * DM é o executor X6 (INV-001); daqui só saem pedidos. O SSE invalida a chave `['social']` a cada `social.*` (`lib/invalidate.ts`).
 */
import { ProductPage, type ProductSummary } from '@homefy/contracts';
import {
  SocialLinkRequested,
  SocialPostsResponse,
  type SocialLinkRequest,
  type SocialPlatform,
} from '@homefy/contracts/social';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { apiGet, apiPost } from './api';

export const useSocialPosts = () =>
  useQuery({
    queryKey: ['social', 'posts'],
    queryFn: () => apiGet('/api/social/posts', SocialPostsResponse),
  });

/** Os produtos que podem receber um post: ativos na loja, com endereço e não removidos (a API recusa os outros com 409). */
export const isLinkable = (p: ProductSummary): boolean =>
  p.shopifyStatus === 'ACTIVE' && p.handle !== null && !p.removed;

/** A busca do produto no formulário: pelo título ou pelo handle, só com 2 letras ou mais. */
export function useProductSearch(text: string) {
  const q = text.trim();
  return useQuery({
    queryKey: ['products', 'social-pick', q],
    enabled: q.length >= 2,
    queryFn: async () => {
      const params = new URLSearchParams({ q, limit: '20' });
      const page = await apiGet(`/api/products?${params}`, ProductPage);
      return page.items.filter(isLinkable).slice(0, 8);
    },
  });
}

const invalidateAfterRequest = (queryClient: ReturnType<typeof useQueryClient>): void => {
  void queryClient.invalidateQueries({ queryKey: ['social'] });
  void queryClient.invalidateQueries({ queryKey: ['approvals'] });
  void queryClient.invalidateQueries({ queryKey: ['ledger'] });
};

/** "Ligar post": abre (ou devolve o que já estava aberto) o cartão. A ligação só existe depois da aprovação. */
export function useLinkPost() {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: (body: SocialLinkRequest) =>
      apiPost('/api/social/links', body, SocialLinkRequested),
    onSettled: () => invalidateAfterRequest(queryClient),
  });
}

/** "Desligar": a proposta `social.unlink_post` (POL-SOCIAL-002) passa sozinha; o X6 grava o desligamento. */
export function useUnlinkPost() {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: (linkId: string) =>
      apiPost(`/api/social/links/${linkId}/unlink`, {}, SocialLinkRequested),
    onSettled: () => invalidateAfterRequest(queryClient),
  });
}

export const PLATFORM_LABEL: Record<SocialPlatform, string> = {
  instagram: 'Instagram',
  facebook: 'Facebook',
};

/** O mesmo formato do contrato (`MetaObjectId`): dígitos, com um `_` no meio nos posts da Página. */
export const POST_ID = /^[0-9]{1,40}(_[0-9]{1,40})?$/;

/** O `utm_content` do calendário (`browfy_001`): o mesmo formato do contrato. */
export const UTM_CONTENT = /^[a-z0-9_]{1,60}$/;

export interface ParsedPostLink {
  /** A plataforma que o endereço diz; `null` quando não é da Meta. */
  platform: SocialPlatform | null;
  /** O id do post quando o endereço o traz; `null` quando não traz (o link do Instagram usa um código curto, não o id). */
  postId: string | null;
  /** Só Instagram: o código do link (`/reel/<código>/`, `/p/<código>/`); o Alfred acha o id na aprovação (G-243). */
  shortcode: string | null;
  /** O endereço, quando é https; vai para o cartão. */
  url: string | null;
}

const FACEBOOK_ID_PATTERNS: readonly RegExp[] = [
  /\/posts\/([0-9]{1,40})(?:[/?#]|$)/,
  /\/videos\/(?:[^/]+\/)?([0-9]{1,40})(?:[/?#]|$)/,
  /\/reel\/([0-9]{1,40})(?:[/?#]|$)/,
  /\/permalink\/([0-9]{1,40})(?:[/?#]|$)/,
];

/** O mesmo formato do contrato (`IgShortcode`). */
export const IG_SHORTCODE = /^[A-Za-z0-9_-]{5,64}$/;
const INSTAGRAM_CODE = /^\/(?:[^/]+\/)?(?:reel|reels|p|tv)\/([A-Za-z0-9_-]{5,64})(?:\/|$)/;

/**
 * Lê o que o dono colou: um id puro, ou o endereço do post. Do Facebook o id costuma vir no caminho (`/posts/<id>`, `/reel/<id>`,
 * `story_fbid=<id>`); o do Instagram (`/reel/<código>`) traz um código curto, que vai no pedido: o Alfred acha o id na conta quando o dono
 * aprova o cartão (G-243). Nada aqui chama a Meta.
 */
export function parsePostLink(raw: string): ParsedPostLink {
  const text = raw.trim();
  const none = { platform: null, postId: null, shortcode: null, url: null };
  if (POST_ID.test(text)) return { ...none, postId: text };
  let url: URL;
  try {
    url = new URL(text);
  } catch {
    return none;
  }
  if (url.protocol !== 'https:') return none;
  const host = url.hostname.toLowerCase().replace(/^(www|m|web)\./, '');
  const href = url.toString();
  if (host === 'instagram.com') {
    const code = INSTAGRAM_CODE.exec(url.pathname)?.[1] ?? null;
    return { platform: 'instagram', postId: null, shortcode: code, url: href };
  }
  if (host === 'facebook.com' || host === 'fb.watch') {
    for (const key of ['story_fbid', 'fbid', 'v']) {
      const value = url.searchParams.get(key);
      if (value && POST_ID.test(value))
        return { platform: 'facebook', postId: value, shortcode: null, url: href };
    }
    for (const pattern of FACEBOOK_ID_PATTERNS) {
      const match = pattern.exec(url.pathname);
      if (match?.[1]) return { platform: 'facebook', postId: match[1], shortcode: null, url: href };
    }
    return { platform: 'facebook', postId: null, shortcode: null, url: href };
  }
  return none;
}
