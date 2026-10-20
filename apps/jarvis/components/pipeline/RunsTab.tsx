'use client';

import type { RunStepView, RunView } from '@homefy/contracts';
import { Ban, Info, RotateCcw } from 'lucide-react';
import { useId, useState } from 'react';
import { errorMessage } from '@/lib/api';
import { cn } from '@/lib/cn';
import { formatDateTime, formatMicroUsd } from '@/lib/format';
import {
  AGENT_LABEL,
  ARTIFACT_KIND_LABEL,
  CONTROL_COMMAND_LABEL,
  CONTROL_REFUSAL_TEXT,
  failureLabel,
  formatDuration,
  RUN_STATE_LABEL,
  STEP_STATUS_LABEL,
} from '@/lib/product-engine';
import { selectIsStale, useJarvisStore } from '@/lib/store';
import { Button } from '../ui/button';
import { EmptyState, ErrorState, Skeleton } from '../ui/states';
import { useProductRuns, useRunControl } from './queries';

/**
 * A aba Execuções (§13.2): os passos de cada execução, as tentativas, os erros, o modelo e o custo. Quem anda a execução é o
 * orquestrador; "Repetir" e "Cancelar" são PEDIDOS (um evento no Ledger) que ele cumpre ou recusa. Uma execução que parou
 * (BLOCKED) diz em português por que parou e o que fazer.
 */
export function RunsTab({ productId }: { productId: string }) {
  const runs = useProductRuns(productId);

  if (runs.isPending) return <Skeleton className="h-40 w-full" />;
  if (runs.isError) return <ErrorState error={runs.error} onRetry={() => void runs.refetch()} />;
  if (runs.data.items.length === 0) {
    return (
      <EmptyState title="Nenhuma execução ainda">
        Quando o produto entrar no fluxo (Analista, Pesquisador, Redator, Construtor de Página e
        Auditor), cada passo aparece aqui, com o modelo, as tentativas e o custo.
      </EmptyState>
    );
  }
  return (
    <ol data-testid="run-list" className="flex flex-col gap-5">
      {runs.data.items.map((run) => (
        <RunCard key={run.id} run={run} productId={productId} />
      ))}
    </ol>
  );
}

function RunCard({ run, productId }: { run: RunView; productId: string }) {
  const simulated = run.steps.some((step) => step.task?.simulated);
  return (
    <li
      data-testid="run"
      data-state={run.state}
      className="flex flex-col gap-3 rounded-(--radius-card) border border-border bg-surface shadow-card p-4"
    >
      <header className="flex flex-col gap-1">
        <h3 className="text-base font-medium">
          {run.playbookId} <span className="num text-dim">v{run.playbookVersion}</span>
        </h3>
        <p className="flex flex-wrap items-center gap-x-3 gap-y-1 text-sm text-dim">
          <span data-testid="run-state" className="text-text">
            {RUN_STATE_LABEL[run.state]}
          </span>
          <span>
            desde <span className="num">{formatDateTime(run.startedAt)}</span>
          </span>
          {run.endedAt ? (
            <span>
              até <span className="num">{formatDateTime(run.endedAt)}</span>
            </span>
          ) : null}
          <span>
            custo de IA <span className="num">{formatMicroUsd(run.costUsdMicros)}</span>
          </span>
          {simulated ? (
            <span
              data-testid="run-simulated"
              className="inline-flex items-center gap-1 text-text"
              title="O modo falso roda os agentes sem chamar nenhum modelo real."
            >
              <Info aria-hidden className="size-3.5 text-working" />
              simulado
            </span>
          ) : null}
        </p>
      </header>

      {run.state === 'blocked' ? (
        <p
          role="status"
          data-testid="run-block-message"
          className="rounded-(--radius-control) border border-border bg-surface-2 px-3 py-2 text-sm"
        >
          {run.blockMessage ?? `Parou: ${run.blockReason ?? 'motivo não informado'}.`}
        </p>
      ) : null}

      {run.lastControl ? (
        <p
          role="status"
          data-testid="run-last-control"
          data-applied={run.lastControl.applied}
          className="text-sm"
        >
          Seu último pedido ({CONTROL_COMMAND_LABEL[run.lastControl.command]}) em{' '}
          <time dateTime={run.lastControl.at} className="num">
            {formatDateTime(run.lastControl.at)}
          </time>
          :{' '}
          {run.lastControl.applied ? (
            <span className="font-medium">cumprido.</span>
          ) : (
            <span className="text-attention">
              recusado, porque{' '}
              {run.lastControl.reason
                ? CONTROL_REFUSAL_TEXT[run.lastControl.reason]
                : 'o orquestrador não deu o motivo'}
              .
            </span>
          )}
        </p>
      ) : null}

      <Steps steps={run.steps} />
      <Controls run={run} productId={productId} />
    </li>
  );
}

function Steps({ steps }: { steps: readonly RunStepView[] }) {
  if (steps.length === 0) return <p className="text-sm text-dim">Nenhum passo começou.</p>;
  return (
    <div className="overflow-x-auto">
      <table data-testid="run-steps" className="w-full text-left text-sm">
        <thead className="text-dim">
          <tr>
            <th scope="col" className="py-1.5 pr-3 font-medium">
              Passo
            </th>
            <th scope="col" className="py-1.5 pr-3 font-medium">
              Situação
            </th>
            <th scope="col" className="py-1.5 pr-3 font-medium">
              Quem e com qual modelo
            </th>
            <th scope="col" className="py-1.5 pr-3 text-right font-medium">
              Custo
            </th>
            <th scope="col" className="py-1.5 text-right font-medium">
              Duração
            </th>
          </tr>
        </thead>
        <tbody>
          {steps.map((step) => (
            <StepRow key={step.id} step={step} />
          ))}
        </tbody>
      </table>
    </div>
  );
}

function StepRow({ step }: { step: RunStepView }) {
  const { task } = step;
  return (
    <tr
      data-testid="run-step"
      data-step={step.key}
      data-attempt={step.attempt}
      data-status={step.status}
      className="border-t border-border align-top"
    >
      <td className="py-1.5 pr-3">
        <code className="num text-xs">{step.key}</code>
        {step.attempt > 1 ? (
          <span className="num ml-1 text-xs text-dim">tentativa {step.attempt}</span>
        ) : null}
      </td>
      <td className="py-1.5 pr-3">
        <span className={cn(step.status === 'failed' && 'text-attention')}>
          {STEP_STATUS_LABEL[step.status]}
        </span>
        {step.label ? <span className="text-dim"> · {step.label}</span> : null}
        {step.failure ? (
          <span className="block text-xs text-attention">{failureLabel(step.failure)}</span>
        ) : null}
        {step.message ? <span className="block text-xs text-dim">{step.message}</span> : null}
        {step.outputArtifact ? (
          <span className="block text-xs text-dim">
            gerou{' '}
            {ARTIFACT_KIND_LABEL[step.outputArtifact.kind as keyof typeof ARTIFACT_KIND_LABEL] ??
              step.outputArtifact.kind}{' '}
            <span className="num">v{step.outputArtifact.version}</span>
          </span>
        ) : null}
        {step.proposalId ? (
          <span className="block text-xs text-dim">enviou uma proposta à política</span>
        ) : null}
      </td>
      <td className="py-1.5 pr-3 text-xs">
        {task ? (
          <>
            <span>{AGENT_LABEL[task.agent]}</span>
            <span className="num block text-dim">
              {task.model} · prompt {task.promptVersion}
              {task.numTurns !== null ? ` · ${task.numTurns} turnos` : ''}
            </span>
            {task.simulated ? <span className="block font-medium text-text">simulado</span> : null}
            {task.error ? <span className="block text-attention">{task.error}</span> : null}
          </>
        ) : (
          <span className="text-dim">—</span>
        )}
      </td>
      <td className="num py-1.5 pr-3 text-right">
        {task && task.costUsdMicros !== null ? formatMicroUsd(task.costUsdMicros) : '—'}
      </td>
      <td className="num py-1.5 text-right">
        {task && task.durationMs !== null ? formatDuration(task.durationMs) : '—'}
      </td>
    </tr>
  );
}

const COMMAND_TEXT = {
  retry: {
    open: 'Repetir o passo',
    ask: 'Repetir o passo que parou? O orquestrador tenta de novo, com a sua observação como dado.',
    confirm: 'Confirmar: repetir',
    done: 'Pedido de repetição enviado. O orquestrador cumpre em seguida; o resultado aparece aqui.',
  },
  cancel: {
    open: 'Cancelar a execução',
    ask: 'Cancelar esta execução? Ela não anda mais; nada que já existe é apagado.',
    confirm: 'Confirmar: cancelar',
    done: 'Pedido de cancelamento enviado. O orquestrador cumpre em seguida.',
  },
} as const;

/** Repetir e cancelar: armar, escrever uma observação (opcional) e confirmar. Com os dados possivelmente atrasados, desativado. */
function Controls({ run, productId }: { run: RunView; productId: string }) {
  const control = useRunControl(productId);
  const stale = useJarvisStore(selectIsStale);
  const [armed, setArmed] = useState<'retry' | 'cancel' | null>(null);
  const [note, setNote] = useState('');
  // O pedido enviado e a resposta que já existia quando ele saiu: o aviso "enviado" vale até chegar uma resposta NOVA do
  // orquestrador (`run.lastControl` mudar), sem depender de relógio.
  const [sent, setSent] = useState<{ command: 'retry' | 'cancel'; previous: string | null } | null>(
    null,
  );
  const noteId = useId();
  const waiting = sent !== null && (run.lastControl?.at ?? null) === sent.previous;

  if (!run.canRetry && !run.canCancel && !waiting) return null;

  function send() {
    if (!armed) return;
    const command = armed;
    control.mutate(
      { runId: run.id, command, note: note.trim() },
      {
        onSuccess: () => {
          setSent({ command, previous: run.lastControl?.at ?? null });
          setArmed(null);
          setNote('');
        },
      },
    );
  }

  return (
    <div className="flex flex-col gap-2">
      <div className="flex flex-wrap gap-2">
        {run.canRetry ? (
          <Button
            size="sm"
            data-testid="run-retry"
            aria-pressed={armed === 'retry'}
            disabled={stale || control.isPending}
            onClick={() => setArmed('retry')}
          >
            <RotateCcw aria-hidden className="size-4" />
            {COMMAND_TEXT.retry.open}
          </Button>
        ) : null}
        {run.canCancel ? (
          <Button
            size="sm"
            data-testid="run-cancel"
            aria-pressed={armed === 'cancel'}
            disabled={stale || control.isPending}
            onClick={() => setArmed('cancel')}
          >
            <Ban aria-hidden className="size-4" />
            {COMMAND_TEXT.cancel.open}
          </Button>
        ) : null}
      </div>

      {armed ? (
        <div
          role="group"
          aria-label="Confirmar o pedido"
          data-testid="run-confirm-panel"
          className="flex flex-col gap-2 rounded-(--radius-control) border border-border bg-surface-2 p-3"
        >
          <p className="text-sm">{COMMAND_TEXT[armed].ask}</p>
          <label htmlFor={noteId} className="text-sm">
            Observação <span className="text-dim">(opcional; fica no Ledger)</span>
          </label>
          <textarea
            id={noteId}
            data-testid="run-note"
            value={note}
            maxLength={500}
            rows={2}
            onChange={(event) => setNote(event.target.value)}
            className="rounded-(--radius-control) border border-border bg-bg px-3 py-2 text-sm"
          />
          <div className="flex gap-2">
            <Button
              size="sm"
              variant={armed === 'cancel' ? 'danger' : 'primary'}
              data-testid="run-confirm"
              disabled={control.isPending || stale}
              onClick={send}
            >
              {control.isPending ? 'Enviando…' : COMMAND_TEXT[armed].confirm}
            </Button>
            <Button size="sm" variant="ghost" onClick={() => setArmed(null)}>
              Voltar
            </Button>
          </div>
        </div>
      ) : null}

      {sent && waiting ? (
        <p role="status" data-testid="run-sent" className="text-sm">
          {COMMAND_TEXT[sent.command].done}
        </p>
      ) : null}
      {control.isError ? (
        <p role="alert" data-testid="run-error" className="text-sm text-attention">
          {errorMessage(control.error)}
        </p>
      ) : null}
    </div>
  );
}
