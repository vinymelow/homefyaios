'use client';

/**
 * O aprendizado no Jarvis (M11; ADR-049): "Reportar falha" em toda entrega de agente (`POST /api/feedback`). A queixa vai para o Ledger e a
 * entrega volta ao agente dono; a tela de cada entrega se atualiza pelo SSE quando a versão nova nasce. O texto é do dono (instrução dele para o
 * agente); o que ele citar entre aspas continua dado (INV-004). `@homefy/contracts/learning` só entra onde o botão aparece (INV-023).
 */
import {
  FeedbackAccepted,
  RevisionDecisionResponse,
  type FeedbackTargetKind,
  type OwnerFeedback,
} from '@homefy/contracts/learning';
import { useMutation, useQueryClient } from '@tanstack/react-query';
import { apiPost } from './api';
import { withStrongConfirmation } from './webauthn';

export type { FeedbackTargetKind };

export function useReportFailure() {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: (body: OwnerFeedback) => apiPost('/api/feedback', body, FeedbackAccepted),
    onSettled: () => void queryClient.invalidateQueries({ queryKey: ['ledger'] }),
  });
}

/** O texto mínimo e máximo do contrato `OwnerFeedback` (a tela confere antes de enviar). */
export const FEEDBACK_TEXT_MIN = 3;
export const FEEDBACK_TEXT_MAX = 2_000;

export type { RevisionDecisionResponse };

/** Depois de responder a uma lição, relê os cartões (o SSE também relê quando o evento chega). */
function useInvalidateDecisions() {
  const queryClient = useQueryClient();
  return () => {
    void queryClient.invalidateQueries({ queryKey: ['approvals'] });
    void queryClient.invalidateQueries({ queryKey: ['ledger'] });
  };
}

/**
 * "Sim" no cartão "Aprender isto?" (T-1106): pede a passkey recente (a Alfred recusa sem ela e o Jarvis abre a biometria uma vez). A resposta
 * diz se aplicou ou se a regressão segurou (T-1107), com o caso.
 */
export function useApproveRevision() {
  const invalidate = useInvalidateDecisions();
  return useMutation({
    mutationFn: (revisionId: string) => {
      const idempotencyKey = crypto.randomUUID(); // repetir depois da passkey reusa a mesma
      return withStrongConfirmation(() =>
        apiPost(`/api/agents/revisions/${revisionId}/approve`, {}, RevisionDecisionResponse, {
          idempotencyKey,
        }),
      );
    },
    onSettled: invalidate,
  });
}

/** "Não" (sem `adjust`) ou "Ajustar" (com o que mudar): nunca pede passkey (não aplicar é o lado seguro). */
export function useRejectRevision() {
  const invalidate = useInvalidateDecisions();
  return useMutation({
    mutationFn: (input: { revisionId: string; adjust?: string }) =>
      apiPost(
        `/api/agents/revisions/${input.revisionId}/reject`,
        input.adjust ? { adjust: input.adjust } : {},
        RevisionDecisionResponse,
      ),
    onSettled: invalidate,
  });
}

/** Desfazer uma lição aplicada (ADR-049 §4): passkey recente; grava e aplica a revisão inversa (nada se apaga). */
export function useUndoRevision() {
  const invalidate = useInvalidateDecisions();
  return useMutation({
    mutationFn: (revisionId: string) => {
      const idempotencyKey = crypto.randomUUID();
      return withStrongConfirmation(() =>
        apiPost(`/api/agents/revisions/${revisionId}/undo`, {}, RevisionDecisionResponse, {
          idempotencyKey,
        }),
      );
    },
    onSettled: invalidate,
  });
}
