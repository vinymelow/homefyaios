'use client';

import { OverviewResponse } from '@homefy/contracts';
import { useQuery } from '@tanstack/react-query';
import { apiGet } from '@/lib/api';
import { useCreativesSummary } from '../creatives/queries';

/**
 * Os dois contadores da navegação (barra lateral e barra inferior): as decisões que esperam o dono (a mesma consulta do Núcleo e
 * da faixa de status: uma leitura só) e os vídeos que esperam a revisão dele (a mesma consulta da tela Criativos). O SSE renova
 * as duas quando um cartão ou um vídeo muda. `loaded` diz se a Alfred já respondeu: antes disso a região viva fica calada.
 */
export function useNavCounts() {
  const overview = useQuery({
    queryKey: ['overview'],
    queryFn: () => apiGet('/api/overview', OverviewResponse),
  });
  const creatives = useCreativesSummary();
  return {
    decisions: overview.data?.approvals.open ?? 0,
    reviewing: creatives.data?.inReview ?? 0,
    decisionsLoaded: overview.data !== undefined,
    creativesLoaded: creatives.data !== undefined,
  };
}
