'use client';

/**
 * A conversa com o Alfred (§12.2: chave fixa `['messages']`; o SSE a invalida quando chega ou sai uma mensagem). Por cursor, nunca
 * por número de página (§11.1): a gaveta carrega a página mais nova e, a pedido, as mais antigas.
 */
import { MessagesPage } from '@homefy/contracts';
import { useInfiniteQuery } from '@tanstack/react-query';
import { apiGet } from '@/lib/api';

export function useMessages() {
  return useInfiniteQuery({
    queryKey: ['messages'],
    initialPageParam: null as string | null,
    queryFn: ({ pageParam }) =>
      apiGet(
        pageParam ? `/api/messages?cursor=${encodeURIComponent(pageParam)}` : '/api/messages',
        MessagesPage,
      ),
    getNextPageParam: (last) => last.nextCursor,
  });
}
