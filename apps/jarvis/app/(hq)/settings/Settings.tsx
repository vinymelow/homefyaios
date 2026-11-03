'use client';

import { PasskeyListResponse, SessionListResponse } from '@homefy/contracts';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { Fingerprint, LogOut, Plus } from 'lucide-react';
import { Button } from '@/components/ui/button';
import { PageHead } from '@/components/ui/page-head';
import { EmptyState, ErrorState, Skeleton } from '@/components/ui/states';
import { apiGet, apiPostVoid } from '@/lib/api';
import { formatDateTime } from '@/lib/format';
import { addPasskey, withStrongConfirmation } from '@/lib/webauthn';
import { AccessPanel } from '@/components/settings/AccessPanel';
import { HealthPanel } from '@/components/settings/HealthPanel';
import { InviteDevice } from '@/components/settings/InviteDevice';
import { UpdatePanel } from '@/components/settings/UpdatePanel';
import { useSystemStatus } from '@/lib/system';

/**
 * Atualizar e Saúde da VPS (M11; ADR-051 pontos 2 e 3), passkeys e sessões (§11.4, §12.1). Registrar ou revogar uma passkey pede a confirmação forte (biometria no próprio
 * botão): uma sessão roubada não consegue cadastrar a passkey do atacante. Revogar uma sessão encerra aquele aparelho.
 */
export function Settings() {
  const queryClient = useQueryClient();
  const sessions = useQuery({
    queryKey: ['auth', 'sessions'],
    queryFn: () => apiGet('/auth/sessions', SessionListResponse),
  });
  const passkeys = useQuery({
    queryKey: ['auth', 'passkeys'],
    queryFn: () => apiGet('/auth/passkeys', PasskeyListResponse),
  });
  const refresh = () => {
    void queryClient.invalidateQueries({ queryKey: ['auth'] });
  };

  const logout = useMutation({
    mutationFn: () => apiPostVoid('/auth/logout'),
    onSuccess: () => window.location.assign('/login'),
  });
  const revokeSession = useMutation({
    mutationFn: (id: string) => apiPostVoid(`/auth/sessions/${id}/revoke`),
    onSuccess: refresh,
  });
  const add = useMutation({
    mutationFn: () => withStrongConfirmation(() => addPasskey()),
    onSuccess: refresh,
  });
  const revokePasskey = useMutation({
    mutationFn: (id: string) =>
      withStrongConfirmation(() => apiPostVoid(`/auth/passkeys/${id}/revoke`)),
    onSuccess: refresh,
  });

  const system = useSystemStatus();
  const failure = [logout, revokeSession, add, revokePasskey].find((m) => m.isError)?.error;

  return (
    <div className="mx-auto flex w-full max-w-3xl flex-col gap-6 p-4">
      <PageHead
        eyebrow="Sistema"
        title="Configurações"
        description="Atualizar o sistema, a saúde da VPS, o acesso pelo domínio e os aparelhos que entram no Jarvis."
      />

      {system.isPending ? (
        <Skeleton className="h-40" />
      ) : system.isError ? (
        <ErrorState error={system.error} onRetry={() => void system.refetch()} />
      ) : (
        <>
          <UpdatePanel status={system.data} />
          <HealthPanel status={system.data} />
        </>
      )}

      <AccessPanel />

      <section
        aria-labelledby="passkeys-title"
        className="rounded-(--radius-card) border border-border bg-surface shadow-card p-4"
      >
        <div className="mb-3 flex items-center justify-between gap-2">
          <h2 id="passkeys-title" className="text-sm font-medium text-dim">
            Passkeys
          </h2>
          <Button
            size="sm"
            data-testid="add-passkey"
            disabled={add.isPending}
            onClick={() => add.mutate()}
          >
            <Plus aria-hidden className="size-4" />
            {add.isPending ? 'Aguardando o aparelho…' : 'Adicionar este aparelho'}
          </Button>
        </div>
        {passkeys.isPending ? (
          <Skeleton className="h-10" />
        ) : passkeys.isError ? (
          <ErrorState error={passkeys.error} onRetry={() => void passkeys.refetch()} />
        ) : passkeys.data.passkeys.length === 0 ? (
          <EmptyState title="Nenhuma passkey" />
        ) : (
          <ul className="divide-y divide-border" data-testid="passkey-list">
            {passkeys.data.passkeys.map((p) => (
              <li key={p.id} className="flex items-center gap-3 py-2 text-sm">
                <Fingerprint aria-hidden className="size-4 text-dim" />
                <span className="flex-1">
                  {p.label ?? 'Sem nome'}{' '}
                  <span className="text-dim">
                    · {p.deviceType === 'multiDevice' ? 'sincronizada' : 'neste aparelho'}
                    {p.rpId === undefined ? '' : ` · vale em ${p.rpId}`} · último uso{' '}
                    {p.lastUsedAt ? formatDateTime(p.lastUsedAt) : 'nunca'}
                  </span>
                </span>
                <Button
                  size="sm"
                  variant="ghost"
                  disabled={revokePasskey.isPending}
                  onClick={() => revokePasskey.mutate(p.id)}
                >
                  Revogar
                </Button>
              </li>
            ))}
          </ul>
        )}
        <InviteDevice />
      </section>

      <section
        aria-labelledby="sessions-title"
        className="rounded-(--radius-card) border border-border bg-surface shadow-card p-4"
      >
        <div className="mb-3 flex items-center justify-between gap-2">
          <h2 id="sessions-title" className="text-sm font-medium text-dim">
            Sessões abertas
          </h2>
          <Button
            size="sm"
            data-testid="logout"
            disabled={logout.isPending}
            onClick={() => logout.mutate()}
          >
            <LogOut aria-hidden className="size-4" />
            Sair deste aparelho
          </Button>
        </div>
        {sessions.isPending ? (
          <Skeleton className="h-10" />
        ) : sessions.isError ? (
          <ErrorState error={sessions.error} onRetry={() => void sessions.refetch()} />
        ) : (
          <ul className="divide-y divide-border" data-testid="session-list">
            {sessions.data.sessions.map((s) => (
              <li key={s.id} className="flex items-center gap-3 py-2 text-sm">
                <span className="flex-1">
                  {s.current ? <strong>Este aparelho</strong> : 'Outro aparelho'}{' '}
                  <span className="text-dim">
                    · visto {formatDateTime(s.lastSeenAt)} ·{' '}
                    {s.userAgent?.slice(0, 60) ?? 'navegador desconhecido'}
                  </span>
                </span>
                {s.current ? null : (
                  <Button
                    size="sm"
                    variant="ghost"
                    disabled={revokeSession.isPending}
                    onClick={() => revokeSession.mutate(s.id)}
                  >
                    Revogar
                  </Button>
                )}
              </li>
            ))}
          </ul>
        )}
      </section>

      {failure ? <ErrorState error={failure} /> : null}
    </div>
  );
}
