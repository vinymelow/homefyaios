'use client';

import type { CreativeDetail, CreativeView, ReviewReason } from '@homefy/contracts';
import { CheckCircle2, CircleHelp, CircleX, ThumbsDown, ThumbsUp, Undo2, X } from 'lucide-react';
import { useEffect, useId, useRef, useState } from 'react';
import { errorMessage } from '@/lib/api';
import {
  canAppeal,
  canApprove,
  canReject,
  CHECK_RESULT_LABEL,
  checkLabel,
  durationText,
  isSimulated,
  providerLabel,
  REJECTED_BY_LABEL,
  REVIEW_REASON_LABEL,
  REVIEW_REQUIRED_LABEL,
} from '@/lib/creatives';
import { formatDateTime, formatMicroUsd } from '@/lib/format';
import { selectIsStale, useJarvisStore } from '@/lib/store';
import { ReportFailure } from '../learning/ReportFailure';
import { Button } from '../ui/button';
import { ErrorState, Skeleton } from '../ui/states';
import { AuditBadge, ChecksBadge, CreativeStatusBadge, SimulatedBadge } from './badges';
import { ReasonChips } from './ReasonChips';
import { useCreativeDetail, useReviewCreative } from './queries';
import { VideoPlayer } from './VideoPlayer';

const DECISION_LABEL = { approve: 'Aprovou', reject: 'Rejeitou', appeal: 'Pediu recurso' } as const;

/** O que dizer no lugar do vídeo enquanto ele não existe (ou nunca vai existir). O motivo da falha fica no resumo, uma vez só. */
function withoutFile(creative: CreativeView): string {
  switch (creative.status) {
    case 'planned':
    case 'requested':
      return 'O pedido está na fila do provedor; o vídeo ainda não chegou.';
    case 'generating':
      return 'O provedor está gerando este vídeo.';
    default:
      return 'Este vídeo não tem arquivo.';
  }
}

/**
 * O vídeo por inteiro (§13.5): o player, o que as checagens mediram, o que o Auditor apontou, o roteiro e as decisões que já foram
 * tomadas, e os botões do dono (aprovar, rejeitar com motivos, pedir recurso do que o Auditor rejeitou). Nada que veio do provedor
 * aparece como texto (INV-004): só o que o Alfred mediu e escreveu.
 */
export function VideoDetail({
  creative,
  onClose,
}: {
  creative: CreativeView;
  onClose: () => void;
}) {
  const dialog = useRef<HTMLDialogElement>(null);
  const titleId = useId();
  const detail = useCreativeDetail(creative.id);
  const current = detail.data?.creative ?? creative;

  useEffect(() => {
    const element = dialog.current;
    if (element && !element.open) element.showModal();
  }, []);

  return (
    <dialog
      ref={dialog}
      data-testid="video-detail"
      aria-labelledby={titleId}
      onClose={onClose}
      className="m-auto max-h-[94dvh] w-[min(96vw,64rem)] overflow-y-auto rounded-(--radius-card) border border-border bg-surface shadow-card p-5 text-text backdrop:bg-black/60"
    >
      <header className="mb-4 flex items-start justify-between gap-3">
        <div className="flex min-w-0 flex-col gap-2">
          <h2 id={titleId} className="num break-all text-base font-semibold">
            {current.name}
          </h2>
          <div className="flex flex-wrap items-center gap-2">
            <CreativeStatusBadge status={current.status} />
            {isSimulated(current) ? <SimulatedBadge /> : null}
            <ChecksBadge checks={current.checks} />
            <AuditBadge verdict={current.auditVerdict} issueCount={current.auditIssueCount} />
          </div>
        </div>
        <Button
          size="sm"
          variant="ghost"
          aria-label="Fechar o vídeo"
          data-testid="video-detail-close"
          onClick={() => dialog.current?.close()}
        >
          <X aria-hidden className="size-4" />
        </Button>
      </header>

      <div className="grid gap-5 md:grid-cols-[minmax(0,18rem)_1fr]">
        <div className="flex flex-col items-center gap-3">
          {current.media ? (
            <>
              <VideoPlayer creativeId={current.id} name={current.name} />
              <p className="num text-center text-xs text-dim">
                {durationText(current.media.durationMs)} · {current.media.width}×
                {current.media.height} · {current.media.hasAudio ? 'com áudio' : 'sem áudio'}
              </p>
            </>
          ) : (
            <p
              data-testid="video-without-file"
              className="rounded-(--radius-card) border border-dashed border-border p-6 text-center text-sm text-dim"
            >
              {withoutFile(current)}
            </p>
          )}
        </div>

        <div className="flex min-w-0 flex-col gap-4">
          <Summary creative={current} />
          {detail.isPending ? (
            <Skeleton className="h-40 w-full" />
          ) : detail.isError ? (
            <ErrorState error={detail.error} onRetry={() => void detail.refetch()} />
          ) : (
            <Loaded detail={detail.data} />
          )}
        </div>
      </div>

      <Decision creative={current} />
      <ReportFailure kind="creative" id={current.id} label="Este vídeo" testId="video" />
    </dialog>
  );
}

function Summary({ creative }: { creative: CreativeView }) {
  return (
    <section aria-labelledby={`${creative.id}-resumo`} className="flex flex-col gap-1.5 text-sm">
      <h3 id={`${creative.id}-resumo`} className="sr-only">
        Resumo
      </h3>
      <p>
        <span className="text-dim">Gancho:</span> “{creative.hookLine}”
      </p>
      <p className="text-dim">
        {providerLabel(creative.provider)} · {creative.lengthSeconds} s pedidos
        {creative.costUsdMicros !== null ? (
          <>
            {' '}
            · custo <span className="num">{formatMicroUsd(creative.costUsdMicros)}</span>
          </>
        ) : (
          <>
            {' '}
            · estimativa <span className="num">{formatMicroUsd(creative.estimateUsdMicros)}</span>
          </>
        )}
      </p>
      {creative.reviewRequiredReason && creative.status === 'in_review' ? (
        <p data-testid="review-why">{REVIEW_REQUIRED_LABEL[creative.reviewRequiredReason]}.</p>
      ) : null}
      {creative.rejectedBy ? (
        <p className="text-attention" data-testid="rejected-by">
          {REJECTED_BY_LABEL[creative.rejectedBy]}
          {creative.reviewReasons.length > 0
            ? `: ${creative.reviewReasons.map((reason) => REVIEW_REASON_LABEL[reason]).join(', ')}`
            : ''}
          .
        </p>
      ) : null}
      {creative.failureMessage && !creative.media ? (
        <p className="text-attention">{creative.failureMessage}</p>
      ) : null}
    </section>
  );
}

function Loaded({ detail }: { detail: CreativeDetail }) {
  const { creative } = detail;
  return (
    <>
      {creative.checks.length > 0 ? (
        <section aria-labelledby={`${creative.id}-checagens`} className="flex flex-col gap-2">
          <h3 id={`${creative.id}-checagens`} className="text-sm font-medium">
            Checagens automáticas
            {detail.visualSource === 'simulated' ? (
              <span className="font-normal text-dim"> · o resultado visual é simulado</span>
            ) : detail.visualSource === 'unavailable' ? (
              <span className="font-normal text-dim"> · ninguém olhou os quadros</span>
            ) : null}
          </h3>
          <ul data-testid="checks-list" className="flex flex-col gap-1 text-sm">
            {creative.checks.map((check) => (
              <li
                key={check.id}
                data-check={check.id}
                data-result={check.result}
                className="flex gap-2"
              >
                {check.result === 'pass' ? (
                  <CheckCircle2 aria-hidden className="mt-0.5 size-4 shrink-0 text-ok" />
                ) : check.result === 'fail' ? (
                  <CircleX aria-hidden className="mt-0.5 size-4 shrink-0 text-attention" />
                ) : (
                  <CircleHelp aria-hidden className="mt-0.5 size-4 shrink-0 text-working" />
                )}
                <span>
                  <strong className="font-medium">{checkLabel(check.id)}</strong>{' '}
                  <span className="text-dim">({CHECK_RESULT_LABEL[check.result]})</span>
                  <br />
                  <span className="text-dim">{check.detail}</span>
                </span>
              </li>
            ))}
          </ul>
        </section>
      ) : null}

      {detail.auditIssues.length > 0 ? (
        <section aria-labelledby={`${creative.id}-auditor`} className="flex flex-col gap-2">
          <h3 id={`${creative.id}-auditor`} className="text-sm font-medium">
            O que o Auditor apontou
          </h3>
          <ul data-testid="audit-issues" className="flex flex-col gap-2 text-sm">
            {detail.auditIssues.map((issue) => (
              <li
                key={`${issue.ruleId}-${issue.location}`}
                className="rounded-(--radius-control) border border-border p-2"
              >
                <p>
                  <strong className="font-medium">{issue.ruleId}</strong>{' '}
                  <span className="text-dim">
                    · {issue.check} · {issue.severity} · {issue.location}
                  </span>
                </p>
                {issue.quote ? <p className="text-dim">“{issue.quote}”</p> : null}
                <p>{issue.fix}</p>
              </li>
            ))}
          </ul>
        </section>
      ) : null}

      <section aria-labelledby={`${creative.id}-roteiro`} className="flex flex-col gap-2">
        <h3 id={`${creative.id}-roteiro`} className="text-sm font-medium">
          Roteiro{' '}
          <span className="font-normal text-dim">
            (o que o vídeo foi pedido para falar e mostrar)
          </span>
        </h3>
        <ol data-testid="script-beats" className="flex flex-col gap-1.5 text-sm">
          {detail.script.beats.map((beat) => (
            <li key={`${beat.beat}-${beat.time}`} className="grid grid-cols-[4.5rem_1fr] gap-2">
              <span className="num text-dim">{beat.time}</span>
              <span>
                {beat.spoken ? <>“{beat.spoken}” </> : null}
                {beat.onScreen ? (
                  <span className="text-dim">[na tela: {beat.onScreen}] </span>
                ) : null}
                <span className="text-dim">{beat.visual}</span>
              </span>
            </li>
          ))}
        </ol>
        <p className="text-sm text-dim">Chamada: {detail.script.cta}</p>
      </section>

      {detail.reviews.length > 0 ? (
        <section aria-labelledby={`${creative.id}-decisoes`} className="flex flex-col gap-2">
          <h3 id={`${creative.id}-decisoes`} className="text-sm font-medium">
            Suas decisões
          </h3>
          <ul data-testid="review-history" className="flex flex-col gap-1 text-sm">
            {detail.reviews.map((review) => (
              <li key={review.id}>
                {DECISION_LABEL[review.decision]}{' '}
                <time dateTime={review.decidedAt} className="num text-dim">
                  {formatDateTime(review.decidedAt)}
                </time>
                {review.reasons.length > 0 ? (
                  <span className="text-dim">
                    {' '}
                    · {review.reasons.map((reason) => REVIEW_REASON_LABEL[reason]).join(', ')}
                  </span>
                ) : null}
                {review.note ? <span className="text-dim"> · “{review.note}”</span> : null}
              </li>
            ))}
          </ul>
        </section>
      ) : null}
    </>
  );
}

/** Os botões do dono: o que se pode fazer depende do estado em que o vídeo está (a Alfred confere de novo ao gravar). */
function Decision({ creative }: { creative: CreativeView }) {
  const stale = useJarvisStore(selectIsStale);
  const review = useReviewCreative();
  const [rejecting, setRejecting] = useState(false);
  const [reasons, setReasons] = useState<ReviewReason[]>([]);
  const [note, setNote] = useState('');
  const noteId = useId();

  const approve = canApprove(creative);
  const reject = canReject(creative);
  const appeal = canAppeal(creative);
  if (!approve && !reject && !appeal) return null;

  // Os motivos e a nota são do formulário de rejeição: uma nota digitada e abandonada ("Voltar") não vai junto com uma aprovação.
  const send = (decision: 'approve' | 'reject' | 'appeal') =>
    review.mutate(
      {
        id: creative.id,
        decision,
        expectedStatus: creative.status,
        ...(decision === 'reject' ? { reasons, note } : {}),
      },
      { onSuccess: () => setRejecting(false) },
    );

  return (
    <section
      aria-label="Sua decisão"
      className="mt-5 flex flex-col gap-3 border-t border-border pt-4"
    >
      {rejecting ? (
        <div data-testid="reject-form" className="flex flex-col gap-3">
          <ReasonChips
            selected={reasons}
            onToggle={(reason) =>
              setReasons((now) =>
                now.includes(reason) ? now.filter((r) => r !== reason) : [...now, reason],
              )
            }
            disabled={review.isPending}
          />
          <div className="flex flex-col gap-1">
            <label htmlFor={noteId} className="text-sm text-dim">
              Uma nota para o Diretor de Criação (opcional, até 500 caracteres)
            </label>
            <textarea
              id={noteId}
              value={note}
              maxLength={500}
              rows={2}
              onChange={(event) => setNote(event.target.value)}
              className="rounded-(--radius-control) border border-border bg-bg px-3 py-2 text-sm"
            />
          </div>
          <div className="flex flex-wrap gap-2">
            <Button
              variant="danger"
              data-testid="reject-confirm"
              disabled={stale || review.isPending}
              onClick={() => send('reject')}
            >
              <ThumbsDown aria-hidden className="size-4" />
              Rejeitar o vídeo
            </Button>
            <Button onClick={() => setRejecting(false)} disabled={review.isPending}>
              Voltar
            </Button>
          </div>
        </div>
      ) : (
        <div className="flex flex-wrap items-center gap-2">
          {approve ? (
            <Button
              variant="primary"
              data-testid="approve"
              disabled={stale || review.isPending}
              onClick={() => send('approve')}
            >
              <ThumbsUp aria-hidden className="size-4" />
              Aprovar
            </Button>
          ) : null}
          {reject ? (
            <Button
              variant="secondary"
              data-testid="reject-open"
              disabled={stale || review.isPending}
              onClick={() => setRejecting(true)}
            >
              <ThumbsDown aria-hidden className="size-4" />
              Rejeitar…
            </Button>
          ) : null}
          {appeal ? (
            <>
              <Button
                variant="primary"
                data-testid="appeal"
                disabled={stale || review.isPending}
                onClick={() => send('appeal')}
              >
                <Undo2 aria-hidden className="size-4" />
                Pedir recurso
              </Button>
              <span className="text-xs text-dim">
                O vídeo volta para a sua revisão; você decide depois de ver.
              </span>
            </>
          ) : null}
        </div>
      )}
      {review.isError ? (
        <p role="alert" data-testid="review-error" className="text-sm text-attention">
          {errorMessage(review.error)}
        </p>
      ) : null}
      {review.isSuccess ? (
        <p role="status" data-testid="review-saved" className="text-sm text-ok">
          {review.data.decision === 'approve'
            ? 'Aprovado.'
            : review.data.decision === 'reject'
              ? 'Rejeitado.'
              : 'Recurso pedido: o vídeo voltou para a sua revisão.'}
        </p>
      ) : null}
    </section>
  );
}
