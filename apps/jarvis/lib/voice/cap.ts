'use client';

/**
 * O teto diário de minutos de voz (ADR-040; G-88, G-94): sem ele não há conversa (INV-011). Definir mexe em dinheiro, então pede a
 * passkey recente, como o kill switch ao descer; o servidor valida a faixa (0 a 600 minutos inteiros) e grava `limit.changed`.
 */
import { LimitSetResponse } from '@homefy/contracts';
import { useMutation, useQueryClient } from '@tanstack/react-query';
import { apiPut } from '../api';
import { withStrongConfirmation } from '../webauthn';

export const VOICE_CAP_KEY = 'voice.daily_minutes_cap';
export const VOICE_CAP_MAX_MINUTES = 600;

/** "30" vira 30; texto vazio, fracionário, negativo ou acima do teto máximo vira `null` (o campo recusa antes de ir ao servidor). */
export function parseCapMinutes(raw: string): number | null {
  const text = raw.trim();
  if (!/^\d{1,3}$/.test(text)) return null;
  const value = Number(text);
  return value >= 0 && value <= VOICE_CAP_MAX_MINUTES ? value : null;
}

export function useSetVoiceCap() {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: async (minutes: number) => {
      const idempotencyKey = crypto.randomUUID(); // uma por pedido: repetir depois da passkey reusa a mesma
      const send = () =>
        apiPut(`/api/limits/${VOICE_CAP_KEY}`, { value: minutes }, LimitSetResponse, {
          idempotencyKey,
        });
      return withStrongConfirmation(send);
    },
    onSuccess: () => {
      void queryClient.invalidateQueries({ queryKey: ['overview'] });
      void queryClient.invalidateQueries({ queryKey: ['ledger'] });
    },
  });
}
