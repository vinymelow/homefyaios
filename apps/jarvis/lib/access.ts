'use client';

/**
 * O acesso pelo domínio (M13; ADR-056): o estado do portão Google e a lista de e-mails permitidos (`/api/access`). Mexer em quem pode entrar pede a
 * passkey recente. Nenhuma resposta traz a credencial do Google (só o estado: ela mora em Conexões).
 */
import {
  AccessEmailsResponse,
  AccessState,
  type WebauthnOriginInfo,
} from '@homefy/contracts/access';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { apiGet, apiPut } from './api';
import { withStrongConfirmation } from './webauthn';

export function useAccess() {
  return useQuery({
    queryKey: ['access'],
    queryFn: () => apiGet('/api/access', AccessState),
  });
}

/** Troca a lista inteira de e-mails permitidos (passkey recente). */
export function useSetAllowedEmails() {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: (emails: string[]) =>
      withStrongConfirmation(() => apiPut('/api/access/emails', { emails }, AccessEmailsResponse)),
    onSuccess: () => {
      void queryClient.invalidateQueries({ queryKey: ['access'] });
      void queryClient.invalidateQueries({ queryKey: ['ledger'] });
    },
  });
}

/** O estado do portão, como o dono lê (e o que fazer). */
export const GATE_STATE_TEXT: Record<
  'off' | 'no_credentials' | 'no_allowlist' | 'ready',
  { label: string; tone: 'ok' | 'warn' | 'neutral'; hint: string }
> = {
  off: {
    label: 'domínio desligado',
    tone: 'neutral',
    hint: 'O Jarvis abre só pela Tailscale. O domínio liga na atualização, com JARVIS_PUBLIC_ORIGIN.',
  },
  no_credentials: {
    label: 'falta o login Google',
    tone: 'warn',
    hint: 'Conexões → Login Google: cole o ID e a chave do cliente. Até lá o domínio responde 503 e ninguém entra.',
  },
  no_allowlist: {
    label: 'falta o e-mail permitido',
    tone: 'warn',
    hint: 'Cadastre abaixo o seu e-mail. Sem nenhum, ninguém entra.',
  },
  ready: { label: 'pronto', tone: 'ok', hint: 'O domínio pede o Google e depois a passkey.' },
};

/** "Tailscale (reserva)" ou "Domínio": como o dono chama cada origem. */
export const originLabel = (origin: Pick<WebauthnOriginInfo, 'kind'>): string =>
  origin.kind === 'primary' ? 'Tailscale (reserva)' : 'Domínio';

/** Minutos em linguagem de gente ("8 h", "45 min"). */
export const minutesText = (minutes: number): string =>
  minutes % 60 === 0
    ? `${minutes / 60} h`
    : minutes > 60
      ? `${Math.floor(minutes / 60)} h ${minutes % 60} min`
      : `${minutes} min`;
