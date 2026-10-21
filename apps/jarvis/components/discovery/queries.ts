'use client';

/**
 * As consultas da Descoberta (§12.2: chave fixa, `staleTime` de 30 s; o SSE invalida antes quando um lote abre, ganha candidato ou
 * fecha). O pedido de um lote é um PEDIDO (`202`): a Alfred só o enfileira, e quem roda o lote é o processo dos agentes.
 */
import {
  DiscoveryBatchAccepted,
  DiscoveryLatestResponse,
  DiscoverySelectResponse,
  type DiscoveryBatchRequest,
  type DiscoverySelectRequest,
} from '@homefy/contracts';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { apiGet, apiPost } from '@/lib/api';

export function useLatestDiscovery() {
  return useQuery({
    queryKey: ['discovery', 'latest'],
    queryFn: () => apiGet('/api/discovery/batches/latest', DiscoveryLatestResponse),
  });
}

export function useRequestBatch() {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: (input: { query: string }) => {
      const query = input.query.trim();
      const body: DiscoveryBatchRequest = query === '' ? {} : { query };
      return apiPost('/api/discovery/batch', body, DiscoveryBatchAccepted);
    },
    onSettled: () => {
      void queryClient.invalidateQueries({ queryKey: ['discovery'] });
      void queryClient.invalidateQueries({ queryKey: ['ledger'] });
    },
  });
}

/**
 * A porta 1: o dono escolhe os candidatos que seguem. Tudo-ou-nada na Alfred; no fim (certo ou errado) relê o lote, o Pipeline e o
 * Ledger, porque uma recusa pode ter vindo de um lote que já mudou.
 */
export function useSelectCandidates() {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: (body: DiscoverySelectRequest) =>
      apiPost('/api/discovery/candidates/select', body, DiscoverySelectResponse),
    onSettled: () => {
      void queryClient.invalidateQueries({ queryKey: ['discovery'] });
      void queryClient.invalidateQueries({ queryKey: ['products'] });
      void queryClient.invalidateQueries({ queryKey: ['ledger'] });
    },
  });
}
