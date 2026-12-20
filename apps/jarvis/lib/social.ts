'use client';

/**
 * O comentário → direct (`/api/social/*`; M15; ADR-073). O dono liga cada post do Instagram ou do Facebook ao produto dele; quem comenta a palavra
 * ("I want") recebe o link desse produto no direct. Ligar é a aprovação: os comentários do post ainda no prazo recebem o link logo depois. Nada é
 * enviado daqui (INV-001). O SSE invalida `['social']` quando um comentário chega, um post é ligado ou um direct sai (`lib/invalidate.ts`).
 */
import {
  SocialLinkSaved,
  SocialLinkView,
  SocialOverview,
  SocialPostsRefreshed,
  type SocialLinkRequest,
  type SocialMediaKind,
  type SocialPlatform,
} from '@homefy/contracts/social';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { apiGet, apiPost } from './api';

export const PLATFORM_LABEL: Record<SocialPlatform, string> = {
  instagram: 'Instagram',
  facebook: 'Facebook',
};

export const MEDIA_KIND_LABEL: Record<SocialMediaKind, string> = {
  reel: 'Reel',
  video: 'Vídeo',
  image: 'Foto',
  carousel: 'Carrossel',
  text: 'Texto',
};

export const useSocialOverview = () =>
  useQuery({ queryKey: ['social'], queryFn: () => apiGet('/api/social', SocialOverview) });

export function useLinkPost() {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: (body: SocialLinkRequest) => apiPost('/api/social/links', body, SocialLinkSaved),
    onSettled: () => {
      void queryClient.invalidateQueries({ queryKey: ['social'] });
      void queryClient.invalidateQueries({ queryKey: ['ledger'] });
    },
  });
}

export function useDeactivateLink() {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: (linkId: string) =>
      apiPost(`/api/social/links/${linkId}/deactivate`, {}, SocialLinkView),
    onSettled: () => void queryClient.invalidateQueries({ queryKey: ['social'] }),
  });
}

/**
 * "Atualizar agora" (ADR-074): pede ao agendador que leia de novo os posts publicados (pelo ClickUp ou não). A lista chega pelo SSE
 * (`social.posts.synced` invalida `['social']`); o pedido repetido em 30 s não pede outra leitura.
 */
export function useRefreshPosts() {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: () => apiPost('/api/social/posts/refresh', {}, SocialPostsRefreshed),
    onSettled: () => void queryClient.invalidateQueries({ queryKey: ['social'] }),
  });
}

/**
 * O id do post a partir do que o dono cola: o id puro (`17890000000000000`, `1040000_2000`) ou um link do Facebook com `story_fbid`/`posts/<id>`.
 * Link do Instagram (`/p/<código>/`) NÃO traz o id numérico: devolve `null` e a tela explica onde achar (o post aparece em "Sem produto" quando
 * alguém comenta, já com o id).
 */
export function parsePostId(raw: string): string | null {
  const text = raw.trim();
  if (/^[0-9]{1,32}(_[0-9]{1,32})?$/.test(text)) return text;
  const match = /(?:story_fbid=|\/posts\/|\/videos\/|\/reel\/)([0-9]{5,32})/.exec(text);
  return match ? (match[1] as string) : null;
}
