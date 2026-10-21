'use client';

/**
 * As consultas da Descoberta (§12.2: chave fixa, `staleTime` de 30 s; o SSE invalida antes quando um lote abre, ganha candidato ou
 * fecha). O pedido de um lote é um PEDIDO (`202`): a Alfred só o enfileira, e quem roda o lote é o processo dos agentes.
 */
import {
  DiscoveryBatchAccepted,
  DiscoveryLatestResponse,
  type DiscoveryBatchRequest,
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
