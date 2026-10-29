'use client';

/**
 * A tela Agentes (M11; ADR-049 §6 e §7; T-1108, T-1109): a ficha de cada agente (`GET /api/agents`, `GET /api/agents/:id`), "Pedir mudança" e
 * "Criar agente" (o Instrutor responde com um cartão "Aplicar esta mudança?" ou com "Precisa de construção"), "Rodar" um agente criado e
 * desativar/reativar (passkey). A tela só pede: quem muda um agente é a aprovação do dono no cartão. O SSE relê `['agents']` quando uma revisão,
 * um agente ou uma entrega muda (`lib/invalidate.ts`). `@homefy/contracts/studio` só entra nesta tela (INV-023).
 */
import {
  StudioAccepted,
  StudioAgentDetail,
  StudioAgentsResponse,
  StudioToggleResponse,
  type StudioRequest,
} from '@homefy/contracts/studio';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { apiGet, apiPost } from './api';
import { withStrongConfirmation } from './webauthn';

export const useAgents = () =>
  useQuery({
    queryKey: ['agents', 'list'],
    queryFn: () => apiGet('/api/agents', StudioAgentsResponse),
  });

export const useAgent = (id: string) =>
  useQuery({
    queryKey: ['agents', 'detail', id],
    queryFn: () => apiGet(`/api/agents/${encodeURIComponent(id)}`, StudioAgentDetail),
  });

function useInvalidateAgents() {
  const queryClient = useQueryClient();
  return () => {
    void queryClient.invalidateQueries({ queryKey: ['agents'] });
    void queryClient.invalidateQueries({ queryKey: ['ledger'] });
  };
}

/** "Pedir mudança": o texto (ou o ditado) vai ao Instrutor; a mudança volta como cartão nesta ficha. */
export function useRequestChange(id: string) {
  const invalidate = useInvalidateAgents();
  return useMutation({
    mutationFn: (body: StudioRequest) =>
      apiPost(`/api/agents/${encodeURIComponent(id)}/requests`, body, StudioAccepted),
    onSettled: invalidate,
  });
}

/** "Criar agente": o Instrutor escreve o agente; ele volta como cartão "Criar este agente?". */
export function useCreateAgent() {
  const invalidate = useInvalidateAgents();
  return useMutation({
    mutationFn: (body: StudioRequest) => apiPost('/api/agents/requests', body, StudioAccepted),
    onSettled: invalidate,
  });
}

/** "Rodar" um agente criado pela tela: a resposta chega nas últimas entregas (o SSE relê a ficha). */
export function useRunAgent(id: string) {
  const invalidate = useInvalidateAgents();
  return useMutation({
    mutationFn: (question: string) =>
      apiPost(`/api/agents/${encodeURIComponent(id)}/run`, { question }, StudioAccepted),
    onSettled: invalidate,
  });
}

/** Desativar ou reativar: passkey recente (muda o que roda). Nada se apaga. */
export function useToggleAgent(id: string) {
  const invalidate = useInvalidateAgents();
  return useMutation({
    mutationFn: (action: 'disable' | 'enable') => {
      const idempotencyKey = crypto.randomUUID(); // repetir depois da passkey reusa a mesma
      return withStrongConfirmation(() =>
        apiPost(`/api/agents/${encodeURIComponent(id)}/${action}`, {}, StudioToggleResponse, {
          idempotencyKey,
        }),
      );
    },
    onSettled: invalidate,
  });
}

/** O texto mínimo e máximo de um pedido (o contrato `StudioRequest`). */
export const REQUEST_TEXT_MIN = 3;
export const REQUEST_TEXT_MAX = 2_000;

export const STATUS_LABEL = { active: 'Ativo', disabled: 'Desativado' } as const;

export { REVISION_KIND_LABEL, REVISION_QUESTION, REVISION_STATUS_LABEL } from './revision-labels';

export const BUILD_NEED_LABEL: Record<string, string> = {
  tool: 'Ferramenta',
  integration: 'Integração',
  playbook_step: 'Passo de playbook',
  contract: 'Contrato',
  policy: 'Política',
  limit: 'Teto ou limite',
  invariant: 'Regra inviolável',
  other: 'Outro',
};
