'use client';

/**
 * As consultas do Pipeline (§12.2: chaves fixas, `staleTime` de 30 s; o SSE invalida antes quando algo muda).
 * `['products', …]` cobre a lista e o resumo (um evento de catálogo relê os dois); `['product', id]` é o detalhe.
 */
import {
  PipelineSummary,
  ProductDetail,
  ProductPage,
  type ProductFilter,
  type ProductSummary,
} from '@homefy/contracts';
import { useInfiniteQuery, useQuery } from '@tanstack/react-query';
import { useEffect, useMemo } from 'react';
import { apiGet } from '@/lib/api';

const PAGE_SIZE = 200;

export function usePipelineSummary() {
  return useQuery({
    queryKey: ['products', 'summary'],
    queryFn: () => apiGet('/api/products/summary', PipelineSummary),
  });
}

/**
 * O quadro precisa de TODOS os produtos para montar as colunas: pede página por página (por cursor, §11.1) até acabar e
 * entrega a lista inteira. A busca por texto é do cliente (instantânea); o filtro de pendência é do servidor.
 */
export function useAllProducts(filter: ProductFilter | null) {
  const query = useInfiniteQuery({
    queryKey: ['products', 'list', filter],
    initialPageParam: null as string | null,
    queryFn: ({ pageParam }) => {
      const params = new URLSearchParams({ limit: String(PAGE_SIZE) });
      if (filter) params.set('filter', filter);
      if (pageParam) params.set('cursor', pageParam);
      return apiGet(`/api/products?${params}`, ProductPage);
    },
    getNextPageParam: (last) => last.nextCursor,
  });

  const { hasNextPage, isFetchingNextPage, isError, fetchNextPage } = query;
  useEffect(() => {
    if (hasNextPage && !isFetchingNextPage && !isError) void fetchNextPage();
  }, [hasNextPage, isFetchingNextPage, isError, fetchNextPage]);

  const products = useMemo<ProductSummary[]>(
    () => query.data?.pages.flatMap((page) => page.items) ?? [],
    [query.data],
  );
  // "Carregando" até a última página chegar: o quadro não mostra números parciais como se fossem os finais.
  const loadingMore = query.isSuccess && hasNextPage;
  return { ...query, products, loadingMore };
}

export function useProductDetail(id: string) {
  return useQuery({
    queryKey: ['product', id],
    queryFn: () => apiGet(`/api/products/${encodeURIComponent(id)}`, ProductDetail),
  });
}
