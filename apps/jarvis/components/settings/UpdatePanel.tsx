'use client';

import type { SystemStatus, SystemUpdatePhase, SystemUpdateView } from '@homefy/contracts/system';
import { ArrowUpCircle, CheckCircle2, CircleAlert, Loader2, Undo2 } from 'lucide-react';
import { errorMessage } from '@/lib/api';
import { formatDateTime } from '@/lib/format';
import { checkingNow, useCheckChannel, useRequestUpdate } from '@/lib/system';
import { pillClass } from '../ui/badges';
import { Button } from '../ui/button';

const STEPS: { phase: Exclude<SystemUpdatePhase, 'rollback'>; label: string }[] = [
  { phase: 'backup', label: 'Cópia do banco' },
  { phase: 'pull', label: 'Baixar' },
  { phase: 'migrate', label: 'Migrar' },
  { phase: 'up', label: 'Subir' },
  { phase: 'health', label: 'Saúde' },
];

const RESULT: Record<
  SystemUpdateView['status'],
  { label: string; tone: 'ok' | 'warn' | 'danger' | 'neutral' | 'info' }
> = {
  queued: { label: 'Na fila', tone: 'info' },
  running: { label: 'Em andamento', tone: 'info' },
  updated: { label: 'Atualizado', tone: 'ok' },
  rolled_back: { label: 'Voltou para a anterior', tone: 'warn' },
  failed: { label: 'Falhou: use o update.sh', tone: 'danger' },
  expired: { label: 'Não feito', tone: 'neutral' },
};

/**
 * Atualizar (ADR-051 ponto 2): a versão no ar, a publicada, o botão (passkey recente), o andamento por etapa e o resultado. Curto e escaneável:
 * o essencial primeiro (pedido do dono, 20/10).
 */
/** O que a última conferência disse, em uma linha. Sem pedido: a cadência automática. */
function checkNote(check: SystemStatus['channelCheck'], checking: boolean): string {
  if (checking) return 'Perguntando ao servidor…';
  if (check === null || check === undefined) return 'Confiro sozinho a cada 30 min.';
  if (check.doneAt === null) return 'O atualizador não respondeu. Tente de novo.';
  const at = new Date(check.doneAt).toLocaleTimeString('pt-BR', {
    hour: '2-digit',
    minute: '2-digit',
  });
  return check.ok ? `Conferido às ${at}.` : `Não consegui conferir às ${at}. Tente de novo.`;
}

export function UpdatePanel({ status }: { status: SystemStatus }) {
  const request = useRequestUpdate();
  const check = useCheckChannel();
  const checking = checkingNow(status.channelCheck);
  const update = status.update;
  const open = update !== null && (update.status === 'queued' || update.status === 'running');
  const canUpdate =
    status.updaterOnline && status.updateAvailable && status.available !== null && !open;

  return (
    <section
      id="atualizar"
      aria-labelledby="update-title"
      data-testid="update-panel"
      className="rounded-(--radius-card) border border-border bg-surface p-4 shadow-card"
    >
      <h2 id="update-title" className="mb-3 text-sm font-medium text-dim">
        Atualizar
      </h2>
      <dl className="grid grid-cols-2 gap-3 text-sm">
        <div>
          <dt className="text-dim">No ar</dt>
          <dd className="num font-medium" data-testid="version-current">
            {status.current ?? '—'}
          </dd>
        </div>
        <div>
          <dt className="text-dim">Disponível</dt>
          <dd className="num font-medium" data-testid="version-available">
            {status.available ?? '—'}
          </dd>
        </div>
      </dl>

      {!status.updaterOnline ? (
        <p className="mt-3 flex items-center gap-2 text-sm text-attention" role="status">
          <CircleAlert aria-hidden className="size-4" />O atualizador não responde. Atualizar fica
          desligado.
        </p>
      ) : !status.updateAvailable && !open ? (
        <p className="mt-3 flex items-center gap-2 text-sm text-dim" data-testid="update-none">
          <CheckCircle2 aria-hidden className="size-4 text-ok" />
          {status.available === null
            ? 'Ainda não conferi se há versão nova.'
            : 'Você está na versão mais nova.'}
        </p>
      ) : null}

      {status.updaterOnline && !open ? (
        <div className="mt-3 flex flex-wrap items-center gap-3">
          <Button
            variant="secondary"
            data-testid="update-check"
            disabled={checking || check.isPending}
            onClick={() => check.mutate()}
          >
            {checking || check.isPending ? (
              <Loader2 aria-hidden className="size-4 animate-spin" />
            ) : null}
            {checking || check.isPending ? 'Conferindo…' : 'Verificar agora'}
          </Button>
          <p className="text-xs text-dim" role="status" data-testid="update-check-note">
            {checkNote(status.channelCheck, checking)}
          </p>
        </div>
      ) : null}
      {check.isError ? (
        <p role="alert" className="mt-2 text-sm text-attention">
          {errorMessage(check.error)}
        </p>
      ) : null}

      {canUpdate ? (
        <Button
          className="mt-4"
          variant="primary"
          data-testid="update-start"
          disabled={request.isPending}
          onClick={() => request.mutate(status.available as string)}
        >
          <ArrowUpCircle aria-hidden className="size-4" />
          {request.isPending ? 'Confirmando…' : `Atualizar para ${status.available}`}
        </Button>
      ) : null}
      {canUpdate ? (
        <p className="mt-2 text-xs text-dim">
          Faz cópia do banco antes. Se a versão nova falhar, volta sozinho.
        </p>
      ) : null}
      {request.isError ? (
        <p role="alert" className="mt-2 text-sm text-attention">
          {errorMessage(request.error)}
        </p>
      ) : null}

      {update !== null ? <UpdateProgress update={update} /> : null}
    </section>
  );
}

function UpdateProgress({ update }: { update: SystemUpdateView }) {
  const open = update.status === 'queued' || update.status === 'running';
  const current = STEPS.findIndex((s) => s.phase === update.phase);
  return (
    <div
      className="mt-4 border-t border-border pt-3"
      data-testid="update-progress"
      data-status={update.status}
    >
      <p className="flex flex-wrap items-center gap-2 text-sm">
        <span className="num">
          {update.fromVersion} → {update.targetVersion}
        </span>
        {open ? (
          <span className={pillClass('info')}>
            <Loader2 aria-hidden className="size-3.5 animate-spin" />
            {update.status === 'queued' ? 'Na fila' : 'Em andamento'}
          </span>
        ) : (
          <span className={pillClass(RESULT[update.status].tone)} data-testid="update-result">
            {update.status === 'rolled_back' ? <Undo2 aria-hidden className="size-3.5" /> : null}
            {RESULT[update.status].label}
          </span>
        )}
      </p>
      {open ? (
        <ol className="mt-3 flex flex-wrap gap-2 text-xs" aria-label="Etapas">
          {STEPS.map((step, i) => {
            const done = update.status === 'running' && current > i;
            const now = update.status === 'running' && current === i;
            return (
              <li
                key={step.phase}
                aria-current={now ? 'step' : undefined}
                className={pillClass(done ? 'ok' : now ? 'info' : 'neutral')}
              >
                {done ? <CheckCircle2 aria-hidden className="size-3.5" /> : null}
                {step.label}
              </li>
            );
          })}
        </ol>
      ) : null}
      {update.message !== null ? (
        <p className="mt-2 text-sm" data-testid="update-message">
          {update.message}
        </p>
      ) : null}
      <p className="mt-1 text-xs text-dim">
        Pedido {formatDateTime(update.requestedAt)}
        {update.finishedAt !== null ? ` · fim ${formatDateTime(update.finishedAt)}` : ''}
        {update.backupRef !== null ? ` · cópia ${update.backupRef}` : ''}
      </p>
    </div>
  );
}
