'use client';

/**
 * As consultas dos anúncios (§12.2: chave fixa sob `['ads']`, que o SSE invalida a cada coleta, ação ou registro de sombra). Tudo é
 * leitura, mais a resposta do dono ao registro de sombra e o pedido do plano de teste (`202`: quem abre a execução é o Alfred).
 */
import {
  AdsOverview,
  AdsPlanRequestResponse,
  AdsProductDetail,
  ShadowListResponse,
  ShadowReport,
  type ShadowAnswer,
} from '@homefy/contracts/ads';
import { InsightRetroResponse } from '@homefy/contracts/insights';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { z } from 'zod';
import { apiGet, apiPost } from '@/lib/api';

export const useAdsOverview = () =>
  useQuery({
    queryKey: ['ads', 'overview'],
    queryFn: () => apiGet('/api/ads/overview', AdsOverview),
  });

export const useAdsProduct = (productId: string) =>
  useQuery({
    queryKey: ['ads', 'product', productId],
    queryFn: () => apiGet(`/api/ads/products/${productId}`, AdsProductDetail),
  });

export const useOpenShadow = () =>
  useQuery({
    queryKey: ['ads', 'shadow', 'open'],
    queryFn: () => apiGet('/api/ads/shadow?open=1&limit=50', ShadowListResponse),
  });

export const useShadowReport = () =>
  useQuery({
    queryKey: ['ads', 'shadow', 'report'],
    queryFn: () => apiGet('/api/ads/shadow/report', ShadowReport),
  });

const Answered = z.object({ id: z.uuid(), answer: z.enum(['agree', 'disagree', 'defer']) });

/** Concordo, não concordo, adiar. Nada é executado: o registro só alimenta o relatório de concordância. */
export function useAnswerShadow() {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: (input: { id: string; answer: ShadowAnswer }) =>
      apiPost(`/api/ads/shadow/${input.id}/answer`, { answer: input.answer }, Answered),
    onSettled: () => {
      void queryClient.invalidateQueries({ queryKey: ['ads'] });
      void queryClient.invalidateQueries({ queryKey: ['ledger'] });
    },
  });
}

/** Pede o plano de teste do produto (cria só uma proposta de rascunho pausado; nada vai ao ar). */
export function useRequestAdsPlan(productId: string) {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: (note: string) =>
      apiPost(
        `/api/products/${productId}/ads/plan`,
        note.trim() === '' ? {} : { note: note.trim() },
        AdsPlanRequestResponse,
      ),
    onSettled: () => {
      void queryClient.invalidateQueries({ queryKey: ['ads'] });
      void queryClient.invalidateQueries({ queryKey: ['product', productId] });
      void queryClient.invalidateQueries({ queryKey: ['products'] });
      void queryClient.invalidateQueries({ queryKey: ['ledger'] });
    },
  });
}

/** A retro semanal do A8 (M7, T-713): a mais recente, ou `null`. O SSE a renova com o evento `insight.report.created` (chave `insights`). */
export const useRetro = () =>
  useQuery({
    queryKey: ['insights', 'retro'],
    queryFn: () => apiGet('/api/insights/retro', InsightRetroResponse),
  });
