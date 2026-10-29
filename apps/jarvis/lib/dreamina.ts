'use client';

/**
 * A Dreamina na tela Conexões (M11, T-1111; ADR-050 ponto 3): a ficha (`GET /api/credentials/dreamina`) e os pedidos do dono — conectar, trocar
 * de conta, testar, desconectar. A tela nunca vê a sessão nem o token: o login é feito pelo executor, e o que chega aqui é o link oficial e o
 * código curto que o dono digita no site da Dreamina, só enquanto valem. Conectar e desconectar pedem a passkey recente; testar não.
 */
import { DreaminaAccepted, DreaminaRequestView, DreaminaState } from '@homefy/contracts/dreamina';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { apiGet, apiPost } from './api';
import { withStrongConfirmation } from './webauthn';

const BASE = '/api/credentials/dreamina';

export function useDreamina() {
  return useQuery({
    queryKey: ['dreamina'],
    queryFn: () => apiGet(BASE, DreaminaState),
  });
}

/** Acompanha um pedido até ele terminar: a cada 1,5 s enquanto está na fila ou esperando o dono. */
export function useDreaminaRequest(id: string | null) {
  return useQuery({
    queryKey: ['dreamina', 'request', id],
    enabled: id !== null,
    queryFn: () => apiGet(`${BASE}/login/${encodeURIComponent(id ?? '')}`, DreaminaRequestView),
    refetchInterval: (query) => {
      const status = query.state.data?.status;
      return status === undefined || status === 'queued' || status === 'awaiting_owner'
        ? 1_500
        : false;
    },
  });
}

function useDreaminaMutation(path: string, strong: boolean, body: () => unknown = () => ({})) {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: () => {
      const call = () => apiPost(`${BASE}/${path}`, body(), DreaminaAccepted);
      return strong ? withStrongConfirmation(call) : call();
    },
    onSettled: () => {
      void queryClient.invalidateQueries({ queryKey: ['dreamina'] });
      void queryClient.invalidateQueries({ queryKey: ['ledger'] });
    },
  });
}

export const useDreaminaLogin = () => useDreaminaMutation('login', true, () => ({ switch: false }));
export const useDreaminaSwitch = () => useDreaminaMutation('login', true, () => ({ switch: true }));
export const useDreaminaLogout = () => useDreaminaMutation('logout', true);
export const useDreaminaTest = () => useDreaminaMutation('test', false);
