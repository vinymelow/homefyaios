'use client';

/**
 * O aprendizado no Jarvis (M11; ADR-049): "Reportar falha" em toda entrega de agente (`POST /api/feedback`). A queixa vai para o Ledger e a
 * entrega volta ao agente dono; a tela de cada entrega se atualiza pelo SSE quando a versão nova nasce. O texto é do dono (instrução dele para o
 * agente); o que ele citar entre aspas continua dado (INV-004). `@homefy/contracts/learning` só entra onde o botão aparece (INV-023).
 */
import {
  FeedbackAccepted,
  type FeedbackTargetKind,
  type OwnerFeedback,
} from '@homefy/contracts/learning';
import { useMutation, useQueryClient } from '@tanstack/react-query';
import { apiPost } from './api';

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
