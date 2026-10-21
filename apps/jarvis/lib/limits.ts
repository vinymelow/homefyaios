'use client';

/**
 * Os tetos que o dono define (`GET` e `PUT /api/limits`; ADR-041 ponto 13; RECONCILIATION G-115). Os três tetos de IA e vídeo são
 * em dinheiro, e o dono pensa em dólares: o campo recebe "6" ou "6,50" e a conta até centavos (ou micro-dólares) é só de inteiros
 * (INV-010). Sem os três definidos nenhum vídeo é gerado (INV-011): nenhum valor vem pronto, o número do pacote é só uma dica
 * "a confirmar". Definir um teto limita um gasto, então pede a passkey recente, como o kill switch ao descer.
 */
import { LimitSetResponse, LimitsResponse, type LimitView } from '@homefy/contracts';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { apiGet, apiPut } from './api';
import { formatCents, formatMicroUsd } from './format';
import { withStrongConfirmation } from './webauthn';

/** Os três tetos de IA e vídeo, com a unidade em que a Alfred guarda cada um. */
export const VIDEO_CAPS = [
  {
    key: 'ai.video_max_cents',
    title: 'Teto por vídeo',
    help: 'O máximo que UM vídeo pode custar. Se a estimativa do provedor passar disso, o vídeo não é pedido.',
    unitsPerDollar: 100,
  },
  {
    key: 'ai.daily_cap_cents',
    title: 'Teto do dia',
    help: 'Tudo que a IA e os vídeos podem custar num dia. O que ainda está sendo gerado conta como gasto.',
    unitsPerDollar: 100,
  },
  {
    key: 'ai.cost_per_product_cap_micros',
    title: 'Teto por produto',
    help: 'Tudo que a IA e os vídeos de UM produto podem custar, desde o começo.',
    unitsPerDollar: 1_000_000,
  },
] as const;
export type VideoCap = (typeof VIDEO_CAPS)[number];

/**
 * Os três tetos das imagens da PÁGINA (M5b; ADR-046 ponto 3; G-163): só APERTAM os tetos gerais acima (a imagem também precisa caber neles) e
 * valem à parte dos de anúncio. Sem eles definidos nenhuma imagem é gerada (INV-011). Todos em centavos.
 */
export const SITE_CAPS = [
  {
    key: 'ai.site.image_max_cents',
    title: 'Teto por imagem',
    help: 'O máximo que UMA imagem da página pode custar. Se a estimativa do provedor passar disso, a imagem não é pedida.',
    unitsPerDollar: 100,
  },
  {
    key: 'ai.site.daily_cap_cents',
    title: 'Teto de imagens por dia',
    help: 'Tudo que as imagens da página podem custar num dia. O que ainda está sendo gerado conta como gasto.',
    unitsPerDollar: 100,
  },
  {
    key: 'ai.site.per_product_cap_cents',
    title: 'Teto de imagens por produto',
    help: 'Tudo que as imagens da página de UM produto podem custar, desde o começo.',
    unitsPerDollar: 100,
  },
] as const;
export type SiteCap = (typeof SITE_CAPS)[number];
export type Cap = VideoCap | SiteCap;

/** Casas decimais que cabem na unidade: centavos têm 2; micro-dólares, 6. */
const decimalsOf = (unitsPerDollar: number): number => String(unitsPerDollar).length - 1;

/**
 * "6" → 600 centavos; "6,5" → 650; "0,05" → 5; "6.50" → 650. Só dólares inteiros e a fração que a unidade comporta; texto, sinal,
 * separador de milhar ou mais casas do que a unidade tem viram `null` (o campo recusa antes de ir ao servidor, que confere a faixa).
 */
export function parseDollars(raw: string, unitsPerDollar: number): number | null {
  const match = /^(\d{1,7})(?:[.,](\d{1,6}))?$/.exec(raw.trim());
  if (!match) return null;
  const decimals = decimalsOf(unitsPerDollar);
  const fraction = match[2] ?? '';
  if (fraction.length > decimals) return null;
  const whole = Number(match[1]);
  const part = Number(fraction.padEnd(decimals, '0') || '0');
  const value = whole * unitsPerDollar + part;
  return Number.isSafeInteger(value) ? value : null;
}

/** Um teto em dólares como o dono lê (`US$ 6,00`, ou `US$ 12,5000` nos micro-dólares). */
export const formatCap = (cap: Cap, value: number): string =>
  cap.unitsPerDollar === 100 ? formatCents(value) : formatMicroUsd(value);

export function useLimits() {
  return useQuery({
    queryKey: ['limits'],
    queryFn: () => apiGet('/api/limits', LimitsResponse),
  });
}

/** Os tetos de dinheiro do vídeo que o dono ainda não definiu. */
export const missingVideoCaps = (items: readonly LimitView[]): VideoCap[] =>
  VIDEO_CAPS.filter((cap) => (items.find((item) => item.key === cap.key)?.value ?? null) === null);

/** Os tetos das imagens da página que o dono ainda não definiu. */
export const missingSiteCaps = (items: readonly LimitView[]): SiteCap[] =>
  SITE_CAPS.filter((cap) => (items.find((item) => item.key === cap.key)?.value ?? null) === null);

export function useSetLimit() {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: async (input: { key: string; value: number }) => {
      const idempotencyKey = crypto.randomUUID(); // uma por pedido: repetir depois da passkey reusa a mesma
      const send = () =>
        apiPut(
          `/api/limits/${encodeURIComponent(input.key)}`,
          { value: input.value },
          LimitSetResponse,
          {
            idempotencyKey,
          },
        );
      return withStrongConfirmation(send);
    },
    onSuccess: () => {
      void queryClient.invalidateQueries({ queryKey: ['limits'] });
      void queryClient.invalidateQueries({ queryKey: ['overview'] });
      void queryClient.invalidateQueries({ queryKey: ['ledger'] });
    },
  });
}
