'use client';

/**
 * As consultas e a mutação das Decisões (§12.2: chaves fixas, `staleTime` de 30 s; o SSE invalida antes quando algo muda).
 * `['approvals', …]` cobre a fila e o cartão: um `approval.*` ou `policy.decided` relê os dois.
 */
import {
  ApprovalCard,
  ApprovalDecisionResponse,
  ApprovalPage,
  ProposalDetail,
  type ApprovalDecision,
} from '@homefy/contracts';
import { useInfiniteQuery, useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { useMemo } from 'react';
import { apiGet, apiPost } from '@/lib/api';
import { withStrongConfirmation } from '@/lib/webauthn';

export type ApprovalFilter = 'open' | 'decided';

const PAGE_SIZE = 50;

/** A fila: abertos pelo prazo (o que vence primeiro vem primeiro), decididos do mais novo. Paginada por cursor (§11.1). */
export function useApprovalList(filter: ApprovalFilter) {
  const query = useInfiniteQuery({
    queryKey: ['approvals', 'list', filter],
    initialPageParam: null as string | null,
    queryFn: ({ pageParam }) => {
      const params = new URLSearchParams({ status: filter, limit: String(PAGE_SIZE) });
      if (pageParam) params.set('cursor', pageParam);
      return apiGet(`/api/approvals?${params}`, ApprovalPage);
    },
    getNextPageParam: (last) => last.nextCursor,
  });
  const cards = useMemo(() => query.data?.pages.flatMap((page) => page.items) ?? [], [query.data]);
  return { ...query, cards };
}

export function useApprovalCard(code: number) {
  return useQuery({
    queryKey: ['approvals', 'card', code],
    queryFn: () => apiGet(`/api/approvals/${code}`, ApprovalCard),
  });
}

/**
 * A proposta com a ação que o executor fez nela: o andamento da execução depois da aprovação (M3). A chave fica sob
 * `['approvals']` de propósito: `action.started/succeeded/failed/rolled_back` e `approval.*` já releem tudo o que é de
 * decisões, então o andamento se atualiza sozinho. `enabled: false` não busca nada (cartão que ainda espera a resposta).
 */
export function useProposalDetail(proposalId: string, enabled: boolean) {
  return useQuery({
    queryKey: ['approvals', 'proposal', proposalId],
    queryFn: () => apiGet(`/api/proposals/${encodeURIComponent(proposalId)}`, ProposalDetail),
    enabled,
  });
}

/**
 * A resposta do dono. Aprovar um cartão de valor alto pede a passkey (a Alfred recusa sem ela e o Jarvis abre a biometria
 * do aparelho uma vez); rejeitar e adiar nunca pedem. O resultado `voided` não é erro: a Alfred rodou a política de novo
 * com fatos frescos e anulou a aprovação (§9.4), e a tela diz por quê.
 */
export function useDecideApproval(code: number) {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: async (input: {
      decision: ApprovalDecision;
      note: string;
      /** Os números marcados no cartão de concorrentes (1..8). Só a aprovação leva a escolha: rejeitar e adiar nunca. */
      selection?: readonly number[];
    }) => {
      const { selection, ...rest } = input;
      const body = input.decision === 'approve' && selection ? { ...rest, selection } : rest;
      const idempotencyKey = crypto.randomUUID(); // uma por resposta: repetir depois da passkey reusa a mesma
      const send = () =>
        apiPost(`/api/approvals/${code}/decision`, body, ApprovalDecisionResponse, {
          idempotencyKey,
        });
      return input.decision === 'approve' ? withStrongConfirmation(send) : send();
    },
    onSettled: () => {
      void queryClient.invalidateQueries({ queryKey: ['approvals'] });
      void queryClient.invalidateQueries({ queryKey: ['overview'] });
      void queryClient.invalidateQueries({ queryKey: ['products'] });
      void queryClient.invalidateQueries({ queryKey: ['product'] });
    },
  });
}
