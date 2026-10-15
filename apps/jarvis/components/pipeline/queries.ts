'use client';

/**
 * As consultas do Pipeline (§12.2: chaves fixas, `staleTime` de 30 s; o SSE invalida antes quando algo muda).
 * `['products', …]` cobre a lista e o resumo (um evento de catálogo relê os dois); `['product', id]` é o detalhe.
 */
import {
  ActionRollbackResponse,
  ArtifactDetail,
  FactVerifyResponse,
  PipelineSummary,
  ProductArtifacts,
  ProductDetail,
  ProductActions,
  ProductFacts,
  ProductPage,
  ProductRuns,
  ProductStorePage,
  RunControlResponse,
  type ProductFilter,
  type ProductSummary,
} from '@homefy/contracts';
import { useInfiniteQuery, useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { useEffect, useMemo } from 'react';
import { apiGet, apiPost } from '@/lib/api';
import { withStrongConfirmation } from '@/lib/webauthn';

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

// --- Abas do detalhe (M2) -----------------------------------------------------------------------------
// Todas as chaves começam em `['product', id, …]`: um evento do produto (ou, quando o evento não diz de qual produto é,
// `['product']`) relê a aba aberta junto com o resumo (§11.3).

const productPath = (id: string) => `/api/products/${encodeURIComponent(id)}`;

export function useProductRuns(id: string) {
  return useQuery({
    queryKey: ['product', id, 'runs'],
    queryFn: () => apiGet(`${productPath(id)}/runs`, ProductRuns),
  });
}

/** Os fatos ativos; com `history`, também os substituídos (o histórico nunca se apaga, INV-006). */
export function useProductFacts(id: string, history: boolean) {
  return useQuery({
    queryKey: ['product', id, 'facts', { history }],
    queryFn: () => apiGet(`${productPath(id)}/facts${history ? '?history=1' : ''}`, ProductFacts),
  });
}

export function useProductArtifacts(id: string) {
  return useQuery({
    queryKey: ['product', id, 'artifacts'],
    queryFn: () => apiGet(`${productPath(id)}/artifacts`, ProductArtifacts),
  });
}

/** Uma versão de artefato (o HTML já vem passado de novo pelo sanitizador da Alfred). `null`: nenhuma escolhida. */
export function useArtifact(productId: string, artifactId: string | null) {
  return useQuery({
    queryKey: ['product', productId, 'artifact', artifactId],
    queryFn: () => apiGet(`/api/artifacts/${encodeURIComponent(artifactId ?? '')}`, ArtifactDetail),
    enabled: artifactId !== null,
  });
}

/** "Confirmar" um fato: o dono diz "isto é verdade". A Alfred grava um fato novo, do mesmo valor, confirmado por você. */
export function useVerifyFact(productId: string) {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: (factId: string) =>
      apiPost(
        `${productPath(productId)}/facts/${encodeURIComponent(factId)}/verify`,
        {},
        FactVerifyResponse,
      ),
    onSettled: () => {
      void queryClient.invalidateQueries({ queryKey: ['product', productId] });
      void queryClient.invalidateQueries({ queryKey: ['ledger'] });
    },
  });
}

/**
 * Cancelar ou repetir uma execução é um PEDIDO (um evento no Ledger); o orquestrador o cumpre ou recusa. A resposta é `202`.
 */
export function useRunControl(productId: string) {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: (input: { runId: string; command: 'cancel' | 'retry'; note: string }) =>
      apiPost(
        `/api/runs/${encodeURIComponent(input.runId)}/${input.command}`,
        { note: input.note },
        RunControlResponse,
      ),
    onSettled: () => {
      void queryClient.invalidateQueries({ queryKey: ['product', productId] });
      void queryClient.invalidateQueries({ queryKey: ['ledger'] });
    },
  });
}

// --- Publicações e reversão (M3) ----------------------------------------------------------------------

/** O que o executor fez no produto (aba Publicações): estado, o snapshot de antes e se dá para reverter. */
export function useProductActions(id: string) {
  return useQuery({
    queryKey: ['product', id, 'actions'],
    queryFn: () => apiGet(`${productPath(id)}/actions`, ProductActions),
  });
}

/**
 * A página como a loja a tinha num snapshot (já sanitizada): a mais recente, ou a pedida. `enabled: false` não busca nada (a
 * comparação só carrega quando o dono a abre).
 */
export function useStorePage(productId: string, snapshotId: string | null, enabled = true) {
  return useQuery({
    queryKey: ['product', productId, 'store-page', snapshotId],
    queryFn: () =>
      apiGet(
        `${productPath(productId)}/store-page${snapshotId ? `?snapshot=${encodeURIComponent(snapshotId)}` : ''}`,
        ProductStorePage,
      ),
    enabled,
  });
}

/**
 * Reverter uma publicação (G-65): pede a passkey recente (a Alfred recusa sem ela e o Jarvis abre a biometria do aparelho uma
 * vez) e CRIA a proposta de reversão; quem escreve na loja é o executor. `force` é a segunda confirmação, para a página
 * editada na loja depois da publicação (INV-006).
 */
export function useRevertAction(productId: string) {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: (input: { actionId: string; force: boolean }) => {
      const idempotencyKey = crypto.randomUUID(); // uma por pedido: repetir depois da passkey reusa a mesma
      return withStrongConfirmation(() =>
        apiPost(
          `/api/actions/${encodeURIComponent(input.actionId)}/rollback`,
          { force: input.force },
          ActionRollbackResponse,
          { idempotencyKey },
        ),
      );
    },
    onSettled: () => {
      void queryClient.invalidateQueries({ queryKey: ['product', productId] });
      void queryClient.invalidateQueries({ queryKey: ['approvals'] });
      void queryClient.invalidateQueries({ queryKey: ['ledger'] });
    },
  });
}
