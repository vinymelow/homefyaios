'use client';

/**
 * Ajustes → Atualizar e Saúde (M11, T-1114; ADR-051): o estado do sistema (`GET /api/system`) e o pedido "Atualizar para a versão X"
 * (`POST /api/system/updates`, passkey recente). A tela relê a cada 2 s enquanto há atualização em andamento; fora disso, a cada minuto (a
 * leitura de saúde do updater é por minuto) e quando o SSE avisa (`system.*`).
 */
import {
  AccessInvite,
  SystemCheckAccepted,
  SystemStatus,
  SystemUpdateAccepted,
} from '@homefy/contracts/system';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { apiGet, apiPost } from './api';
import { withStrongConfirmation } from './webauthn';

export function useSystemStatus() {
  return useQuery({
    queryKey: ['system'],
    queryFn: () => apiGet('/api/system', SystemStatus),
    refetchInterval: (query) => {
      const status = query.state.data?.update?.status;
      if (status === 'queued' || status === 'running') return 2_000;
      // "Verificar agora" em andamento: o updater atende em segundos.
      if (checkingNow(query.state.data?.channelCheck)) return 2_000;
      // Integração desligada (ADR-053): o dono pode estar conectando agora em Conexões; a recarga do processo aparece em segundos.
      const waiting = query.state.data?.integrations.some((p) =>
        p.integrations.some((i) => i.state === 'off'),
      );
      return waiting ? 10_000 : 60_000;
    },
  });
}

/** Um pedido de conferência ainda aberto e recente (mais velho que isto, o updater não atendeu: a tela para de esperar). */
const CHECK_WAIT_MS = 90_000;
export function checkingNow(
  check: SystemStatus['channelCheck'],
  now: number = Date.now(),
): boolean {
  return (
    check !== null &&
    check !== undefined &&
    check.doneAt === null &&
    now - new Date(check.requestedAt).getTime() < CHECK_WAIT_MS
  );
}

/** "Verificar agora" (G-203): pede ao updater que releia o canal de versões. Só leitura: sem passkey. */
export function useCheckChannel() {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: () => apiPost('/api/system/check', {}, SystemCheckAccepted),
    onSettled: () => void queryClient.invalidateQueries({ queryKey: ['system'] }),
  });
}

export function useRequestUpdate() {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: (targetVersion: string) =>
      withStrongConfirmation(() =>
        apiPost('/api/system/updates', { targetVersion }, SystemUpdateAccepted),
      ),
    onSettled: () => {
      void queryClient.invalidateQueries({ queryKey: ['system'] });
      void queryClient.invalidateQueries({ queryKey: ['ledger'] });
    },
  });
}

/**
 * "Convidar outro aparelho": o link de uso único volta só nesta resposta (passkey recente). `origin` é "Onde usar" (M13; ADR-056): a passkey nasce
 * presa à origem do link, então o convite do domínio é gerado na Tailscale com a origem do domínio. Sem `origin`, a de quem pediu.
 */
export function useInviteDevice() {
  return useMutation({
    mutationFn: (origin?: string) =>
      withStrongConfirmation(() =>
        apiPost('/auth/invites', origin === undefined ? {} : { origin }, AccessInvite),
      ),
  });
}

const GB = 1024 ** 3;
const MB = 1024 ** 2;
export const formatBytes = (bytes: number): string =>
  bytes >= GB
    ? `${(bytes / GB).toLocaleString('pt-BR', { maximumFractionDigits: 1 })} GB`
    : bytes >= MB
      ? `${Math.round(bytes / MB).toLocaleString('pt-BR')} MB`
      : `${Math.max(1, Math.round(bytes / 1024)).toLocaleString('pt-BR')} KB`;

export const percent = (used: number, total: number): number =>
  total <= 0 ? 0 : Math.round((used / total) * 100);
