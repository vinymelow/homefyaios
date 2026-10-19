'use client';

/**
 * As consultas dos criativos (§12.2: chaves fixas, `staleTime` de 30 s; o SSE invalida antes quando algo muda). Todas começam em
 * `['creatives', …]`: um evento `creative.*` relê tudo de uma vez. O vídeo em si NÃO passa por aqui: o navegador o pede direto a
 * `/api/creatives/:id/media` (o proxy da Alfred, atrás do cookie), e nunca vê o endereço do armazenamento.
 */
import {
  CreativeDetail,
  CreativeListResponse,
  CreativeReport,
  CreativeReviewResponse,
  CreativesOptionsResponse,
  CreativesRequestResponse,
  CreativesSummaryResponse,
  type CreativeStatus,
  type CreativeView,
  type ReviewReason,
  type VideoProviderId,
} from '@homefy/contracts';
import { useInfiniteQuery, useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { useEffect, useMemo } from 'react';
import { apiGet, apiPost } from '@/lib/api';

const PAGE_SIZE = 200;

/** O endereço do vídeo: SEMPRE o proxy da Alfred. */
export const mediaUrl = (creativeId: string): string =>
  `/api/creatives/${encodeURIComponent(creativeId)}/media`;

export function useCreativesSummary() {
  return useQuery({
    queryKey: ['creatives', 'summary'],
    queryFn: () => apiGet('/api/creatives/summary', CreativesSummaryResponse),
  });
}

export function useCreativesOptions() {
  return useQuery({
    queryKey: ['creatives', 'options'],
    queryFn: () => apiGet('/api/creatives/options', CreativesOptionsResponse),
  });
}

export interface CreativesFilter {
  product?: string | undefined;
  status?: CreativeStatus | undefined;
}

/**
 * Os vídeos do filtro, TODOS: pede página por página (por cursor) até acabar. A matriz de um produto e a fila da revisão precisam da
 * lista inteira para não mostrar uma matriz furada.
 */
export function useAllCreatives(filter: CreativesFilter, enabled = true) {
  const query = useInfiniteQuery({
    queryKey: ['creatives', 'list', filter.product ?? null, filter.status ?? null],
    initialPageParam: null as string | null,
    enabled,
    queryFn: ({ pageParam }) => {
      const params = new URLSearchParams({ limit: String(PAGE_SIZE) });
      if (filter.product) params.set('product', filter.product);
      if (filter.status) params.set('status', filter.status);
      if (pageParam) params.set('cursor', pageParam);
      return apiGet(`/api/creatives?${params}`, CreativeListResponse);
    },
    getNextPageParam: (last) => last.nextCursor,
  });

  const { hasNextPage, isFetchingNextPage, isError, fetchNextPage } = query;
  useEffect(() => {
    if (hasNextPage && !isFetchingNextPage && !isError) void fetchNextPage();
  }, [hasNextPage, isFetchingNextPage, isError, fetchNextPage]);

  const items = useMemo<CreativeView[]>(
    () => query.data?.pages.flatMap((page) => page.items) ?? [],
    [query.data],
  );
  // "Carregando" até a última página chegar: nada de matriz parcial como se fosse a final.
  const loadingMore = query.isSuccess && hasNextPage;
  return { ...query, items, loadingMore };
}

export function useCreativeDetail(id: string | null) {
  return useQuery({
    queryKey: ['creatives', 'detail', id],
    queryFn: () => apiGet(`/api/creatives/${encodeURIComponent(id ?? '')}`, CreativeDetail),
    enabled: id !== null,
  });
}

export function useCreativesReport(productId: string) {
  return useQuery({
    queryKey: ['creatives', 'report', productId],
    queryFn: () =>
      apiGet(
        `/api/creatives/report?by=provider&product=${encodeURIComponent(productId)}`,
        CreativeReport,
      ),
  });
}

/** Pedir uma rodada é um PEDIDO (`creatives.requested` no Ledger, `202`); o orquestrador abre a execução. */
export function useRequestCreatives(productId: string) {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: (input: { providers: VideoProviderId[]; note: string }) =>
      apiPost(
        `/api/products/${encodeURIComponent(productId)}/creatives`,
        {
          providers: input.providers,
          ...(input.note.trim() === '' ? {} : { note: input.note.trim() }),
        },
        CreativesRequestResponse,
      ),
    onSettled: () => {
      void queryClient.invalidateQueries({ queryKey: ['creatives'] });
      void queryClient.invalidateQueries({ queryKey: ['product', productId] });
      void queryClient.invalidateQueries({ queryKey: ['ledger'] });
    },
  });
}

export interface ReviewInput {
  id: string;
  decision: 'approve' | 'reject' | 'appeal';
  /** O estado que o dono viu: se o vídeo mudou desde então, a Alfred responde 409 e nada é gravado. */
  expectedStatus: CreativeStatus;
  reasons?: readonly ReviewReason[];
  note?: string;
}

export function useReviewCreative() {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: (input: ReviewInput) =>
      apiPost(
        `/api/creatives/${encodeURIComponent(input.id)}/review`,
        {
          decision: input.decision,
          expectedStatus: input.expectedStatus,
          ...(input.reasons && input.reasons.length > 0 ? { reasons: input.reasons } : {}),
          ...(input.note && input.note.trim() !== '' ? { note: input.note.trim() } : {}),
        },
        CreativeReviewResponse,
      ),
    onSettled: () => {
      void queryClient.invalidateQueries({ queryKey: ['creatives'] });
      void queryClient.invalidateQueries({ queryKey: ['overview'] });
      void queryClient.invalidateQueries({ queryKey: ['ledger'] });
    },
  });
}
