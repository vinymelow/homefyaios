'use client';

import type { DreaminaRequestView, DreaminaState } from '@homefy/contracts/dreamina';
import { useQueryClient } from '@tanstack/react-query';
import { CheckCircle2, Clapperboard, ExternalLink, Fingerprint, Hourglass } from 'lucide-react';
import { useEffect, useState } from 'react';
import { errorMessage } from '@/lib/api';
import {
  useDreamina,
  useDreaminaLogin,
  useDreaminaLogout,
  useDreaminaRequest,
  useDreaminaSwitch,
  useDreaminaTest,
} from '@/lib/dreamina';
import { formatDateTime, formatTime } from '@/lib/format';
import { pillClass } from '../ui/badges';
import { Button } from '../ui/button';
import { ErrorState, Skeleton } from '../ui/states';

const DAY = new Intl.DateTimeFormat('pt-BR', {
  timeZone: 'Europe/Lisbon',
  day: '2-digit',
  month: '2-digit',
  year: 'numeric',
});
const credits = (n: number): string => n.toLocaleString('pt-BR');

const OPEN = new Set(['queued', 'awaiting_owner']);

/**
 * A ficha da Dreamina na tela Conexões (M11, T-1111; ADR-050 ponto 3). A Dreamina não tem chave: o login é por código de dispositivo, feito
 * pelo executor. A ficha mostra o link oficial e o código para o dono autorizar no site; depois, a conta, os créditos e quando vencem.
 * Conectar não gera vídeo nem gasta crédito. Texto curto e escaneável (pedido do dono, 20/10).
 */
export function DreaminaCard() {
  const state = useDreamina();
  return (
    <section
      aria-labelledby="svc-dreamina"
      data-testid="dreamina-card"
      className="flex flex-col gap-3 rounded-(--radius-card) border border-border bg-surface p-4 shadow-card"
    >
      <h2 id="svc-dreamina" className="flex items-center gap-2 text-base font-medium">
        <Clapperboard aria-hidden className="size-4 text-dim" />
        Dreamina (vídeo Seedance)
      </h2>
      {state.isPending ? (
        <Skeleton className="h-20 w-full" />
      ) : state.isError ? (
        <ErrorState error={state.error} onRetry={() => void state.refetch()} />
      ) : (
        <DreaminaBody state={state.data} />
      )}
    </section>
  );
}

function DreaminaBody({ state }: { state: DreaminaState }) {
  const queryClient = useQueryClient();
  const login = useDreaminaLogin();
  const switchAccount = useDreaminaSwitch();
  const logout = useDreaminaLogout();
  const test = useDreaminaTest();
  const [activeId, setActiveId] = useState<string | null>(null);
  const [confirmLogout, setConfirmLogout] = useState(false);
  // O pedido que a ficha acompanha: o que o dono acabou de fazer, ou o login em andamento (depois de recarregar a página).
  const active = useDreaminaRequest(activeId ?? state.pending?.id ?? null);
  const request = active.data ?? null;
  const open = request !== null && OPEN.has(request.status);

  // A ficha relê quando o pedido termina (o SSE também avisa; isto cobre a aba sem o fluxo de eventos).
  const finished = request !== null && !OPEN.has(request.status);
  useEffect(() => {
    if (finished) void queryClient.invalidateQueries({ queryKey: ['dreamina'], exact: true });
  }, [finished, queryClient]);

  const track = (accepted: { request: DreaminaRequestView } | undefined): void => {
    if (accepted) setActiveId(accepted.request.id);
  };
  const busy = login.isPending || switchAccount.isPending || logout.isPending || open;
  const failure = [login, switchAccount, logout, test].find((m) => m.isError)?.error;

  return (
    <div className="flex flex-col gap-3">
      <div className="flex flex-wrap items-center gap-2">
        {state.connected ? (
          <span className={pillClass('ok')} data-testid="dreamina-status">
            <CheckCircle2 aria-hidden className="size-3.5" />
            conectada
          </span>
        ) : open ? (
          <span className={pillClass('warn')} data-testid="dreamina-status">
            <Hourglass aria-hidden className="size-3.5" />
            esperando você autorizar
          </span>
        ) : (
          <span className={pillClass('neutral')} data-testid="dreamina-status">
            não conectada
          </span>
        )}
        <span className="text-xs text-dim">CLI {state.cliVersion} · só no executor</span>
      </div>

      {state.connected && state.account ? (
        <dl
          className="grid grid-cols-[auto_1fr] gap-x-3 gap-y-1 text-sm"
          data-testid="dreamina-account"
        >
          <dt className="text-dim">Conta</dt>
          <dd data-testid="dreamina-account-name">{state.account.name ?? 'sem nome'}</dd>
          <dt className="text-dim">Créditos</dt>
          <dd className="num" data-testid="dreamina-credits">
            {state.account.credits === null ? 'não informado' : credits(state.account.credits)}
          </dd>
          <dt className="text-dim">Vencem em</dt>
          <dd className="num" data-testid="dreamina-expiry">
            {state.account.creditsExpireAt === null
              ? 'não informado'
              : DAY.format(new Date(state.account.creditsExpireAt))}
          </dd>
        </dl>
      ) : null}
      {state.connected && state.connectedAt ? (
        <p className="text-xs text-dim">Conectada em {formatDateTime(state.connectedAt)}.</p>
      ) : null}
      {state.lastTest ? (
        <p className="text-xs text-dim" data-testid="dreamina-last-test">
          Último teste: {state.lastTest.ok ? 'deu certo' : 'falhou'} — {state.lastTest.message}
        </p>
      ) : null}

      {request?.status === 'queued' ? (
        <p role="status" className="text-sm text-dim" data-testid="dreamina-queued">
          Pedindo o código ao executor…
        </p>
      ) : null}
      {request?.status === 'awaiting_owner' && request.userCode && request.verificationUri ? (
        <div
          role="status"
          data-testid="dreamina-challenge"
          className="flex flex-col gap-2 rounded-(--radius-control) border border-border bg-bg p-3"
        >
          <ol className="list-decimal pl-5 text-sm">
            <li>
              Abra o{' '}
              <a
                href={request.verificationUri}
                target="_blank"
                rel="noopener noreferrer"
                className="inline-flex items-center gap-1 font-medium text-accent underline"
                data-testid="dreamina-link"
              >
                site da Dreamina
                <ExternalLink aria-hidden className="size-3.5" />
              </a>
              .
            </li>
            <li>Confira o código e autorize.</li>
          </ol>
          <p className="num text-2xl font-semibold tracking-widest" data-testid="dreamina-code">
            {request.userCode}
          </p>
          {request.codeExpiresAt ? (
            <p className="text-xs text-dim">Vale até {formatTime(request.codeExpiresAt)}.</p>
          ) : null}
        </div>
      ) : null}
      {request !== null && (request.status === 'failed' || request.status === 'expired') ? (
        <p role="alert" className="text-sm text-attention" data-testid="dreamina-message">
          {request.message ?? 'Não deu certo. Tente de novo.'}
        </p>
      ) : null}
      {request !== null && request.status === 'tested' && request.message ? (
        <p role="status" className="text-sm text-dim" data-testid="dreamina-message">
          {request.message}
        </p>
      ) : null}

      <div className="flex flex-wrap items-center gap-2">
        {state.connected ? (
          <>
            <Button
              variant="secondary"
              data-testid="dreamina-test"
              disabled={busy || test.isPending}
              onClick={() => test.mutate(undefined, { onSuccess: track })}
            >
              {test.isPending ? 'Pedindo…' : 'Testar conexão'}
            </Button>
            <Button
              variant="secondary"
              data-testid="dreamina-switch"
              disabled={busy}
              onClick={() => switchAccount.mutate(undefined, { onSuccess: track })}
            >
              <Fingerprint aria-hidden className="size-4" />
              Trocar conta
            </Button>
            {confirmLogout ? (
              <span className="flex items-center gap-2" data-testid="dreamina-logout-confirm">
                <span className="text-sm">Sem a sessão, nada é gerado na Dreamina.</span>
                <Button
                  variant="danger"
                  data-testid="dreamina-logout-yes"
                  disabled={busy}
                  onClick={() =>
                    logout.mutate(undefined, {
                      onSuccess: track,
                      onSettled: () => setConfirmLogout(false),
                    })
                  }
                >
                  <Fingerprint aria-hidden className="size-4" />
                  {logout.isPending ? 'Confirmando…' : 'Desconectar'}
                </Button>
                <Button variant="ghost" onClick={() => setConfirmLogout(false)}>
                  Cancelar
                </Button>
              </span>
            ) : (
              <Button
                variant="secondary"
                data-testid="dreamina-logout"
                disabled={busy}
                onClick={() => setConfirmLogout(true)}
              >
                Desconectar
              </Button>
            )}
          </>
        ) : (
          <Button
            variant="primary"
            data-testid="dreamina-connect"
            disabled={busy}
            onClick={() => login.mutate(undefined, { onSuccess: track })}
          >
            <Fingerprint aria-hidden className="size-4" />
            {login.isPending ? 'Confirmando…' : 'Conectar'}
          </Button>
        )}
      </div>
      <p className="text-xs text-dim">
        Conectar não gera vídeo nem gasta crédito. Cada vídeo passa pelos seus tetos.
      </p>
      {failure ? (
        <p role="alert" className="text-sm text-attention" data-testid="dreamina-error">
          {errorMessage(failure)}
        </p>
      ) : null}
    </div>
  );
}
