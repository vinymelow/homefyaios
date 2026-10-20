'use client';

import type { CreativeView, ReviewReason } from '@homefy/contracts';
import { ArrowLeft, Keyboard, SkipForward, ThumbsDown, ThumbsUp, X } from 'lucide-react';
import { useCallback, useEffect, useId, useMemo, useRef, useState } from 'react';
import { errorMessage } from '@/lib/api';
import {
  checkLabel,
  CHECK_RESULT_LABEL,
  isSimulated,
  providerLabel,
  REVIEW_REASON_LABEL,
  REVIEW_REQUIRED_LABEL,
  splitAngle,
} from '@/lib/creatives';
import {
  intentForKey,
  nextUndecided,
  SHORTCUTS,
  tally,
  type Intent,
  type Outcomes,
} from '@/lib/review-mode';
import { selectIsStale, useJarvisStore } from '@/lib/store';
import { Button } from '../ui/button';
import { AuditBadge, ChecksBadge, SimulatedBadge } from './badges';
import { ReasonChips } from './ReasonChips';
import { mediaUrl, useCreativeDetail, useReviewCreative } from './queries';
import { VideoPlayer } from './VideoPlayer';

/**
 * O que o teclado e as respostas da rede leem e mudam: o vídeo da vez, as decisões e os motivos. Eles não esperam a tela redesenhar
 * (uma tecla ou uma resposta chega ENTRE dois desenhos), então isto vive numa referência atualizada na hora (`live`) e o estado do
 * React só a espelha para a tela. Com o retrato do último desenho, três `A` seguidos decidiam o mesmo vídeo, `R`, `1` e `Enter`
 * perdiam o motivo, e a resposta de um vídeo era apagada por uma tecla que chegava antes de ela ser desenhada (o painel de fim
 * ficava em "gravando 1…" para sempre: o e2e do M5 viu).
 */
interface Live {
  index: number;
  outcomes: Outcomes;
  rejecting: boolean;
  reasons: ReviewReason[];
}
const START: Live = { index: 0, outcomes: {}, rejecting: false, reasons: [] };

/**
 * O modo revisão (§13.5): um vídeo por vez, em tela cheia, para o dono revisar a fila (15 vídeos em menos de 5 minutos só com o
 * teclado ou no celular). `A` aprova e passa ao próximo; `R` abre os cinco motivos rápidos (1 a 5), `Enter` confirma e `Esc` volta.
 * A decisão vai para a Alfred sem travar a tela: o dono já está no próximo vídeo, e se a Alfred recusar (o vídeo mudou desde que
 * ele o viu, 409) o aviso aparece no alto e o vídeo volta à fila. A fila é a de quando o modo abriu: um evento que chega no meio não
 * a embaralha. Sem o tempo real a tela fica só para ver, como o resto das decisões (§12.2).
 */
export function ReviewMode({
  items,
  onClose,
}: {
  items: readonly CreativeView[];
  onClose: () => void;
}) {
  const dialog = useRef<HTMLDialogElement>(null);
  const video = useRef<HTMLVideoElement>(null);
  const titleId = useId();
  const stale = useJarvisStore(selectIsStale);
  const review = useReviewCreative();

  // A fila e os dados de cada vídeo ficam como estavam quando o modo abriu.
  const [snapshot] = useState(() => items);
  const queue = useMemo(() => snapshot.map((item) => item.id), [snapshot]);
  const byId = useMemo(() => new Map(snapshot.map((item) => [item.id, item])), [snapshot]);

  const live = useRef<Live>(START);
  const [view, setView] = useState<Live>(START);
  const { index, outcomes, rejecting, reasons } = view;
  /** Toda mudança passa por aqui: a referência vale na hora, e o estado leva a mesma coisa à tela. */
  const change = useCallback((next: (now: Live) => Live) => {
    live.current = next(live.current);
    setView(live.current);
  }, []);
  const staleNow = useRef(stale);
  useEffect(() => {
    staleNow.current = stale;
  }, [stale]);
  const [help, setHelp] = useState(false);
  const [announcement, setAnnouncement] = useState('');

  const counts = tally(queue, outcomes);
  const decided = counts.approved + counts.rejected + counts.sending;
  const finished = counts.pending === 0 && counts.errors === 0;
  const currentId = queue[index];
  const current = currentId === undefined ? undefined : byId.get(currentId);
  const upcomingIndex = nextUndecided(queue, outcomes, index);
  const upcoming =
    upcomingIndex === null || upcomingIndex === index ? undefined : queue[upcomingIndex];
  const detail = useCreativeDetail(finished || !current ? null : current.id);
  const failed = queue.filter((id) => outcomes[id]?.kind === 'error');

  useEffect(() => {
    const element = dialog.current;
    if (element && !element.open) element.showModal();
  }, []);

  // O navegador foca o primeiro botão do diálogo ao abri-lo ("Teclas", no cabeçalho), e num botão o Enter é do botão: sem isto, R, 1 e
  // Enter abririam a ajuda em vez de rejeitar (só no teclado, §13.5). Ao abrir os motivos o foco vai para "Rejeitar", onde o Enter vale.
  const rejectConfirm = useRef<HTMLButtonElement>(null);
  useEffect(() => {
    if (rejecting) rejectConfirm.current?.focus();
  }, [rejecting]);

  const goTo = useCallback(
    (next: number) => change((now) => ({ ...now, index: next, rejecting: false, reasons: [] })),
    [change],
  );

  const { mutateAsync: sendReview } = review;
  const decide = useCallback(
    (decision: 'approve' | 'reject') => {
      const now = live.current;
      const id = queue[now.index];
      const target = id === undefined ? undefined : byId.get(id);
      if (staleNow.current || !target || now.outcomes[target.id]?.kind === 'sending') return;
      const chosen = decision === 'reject' ? now.reasons : [];
      const sending: Outcomes = { ...now.outcomes, [target.id]: { kind: 'sending' } };
      change((latest) => ({
        ...latest,
        index: nextUndecided(queue, sending, latest.index) ?? latest.index,
        outcomes: sending,
        rejecting: false,
        reasons: [],
      }));
      setAnnouncement(`${decision === 'approve' ? 'Aprovado' : 'Rejeitado'}: ${target.name}.`);
      sendReview({
        id: target.id,
        decision,
        expectedStatus: 'in_review',
        ...(decision === 'reject' ? { reasons: chosen.length > 0 ? chosen : ['other'] } : {}),
      }).then(
        () =>
          change((latest) => ({
            ...latest,
            outcomes: {
              ...latest.outcomes,
              [target.id]: { kind: decision === 'approve' ? 'approved' : 'rejected' },
            },
          })),
        (error: unknown) =>
          change((latest) => ({
            ...latest,
            outcomes: {
              ...latest.outcomes,
              [target.id]: { kind: 'error', message: errorMessage(error) },
            },
          })),
      );
    },
    [queue, byId, sendReview, change],
  );

  const run = useCallback(
    (intent: Intent) => {
      const now = live.current;
      switch (intent.kind) {
        case 'approve':
          return decide('approve');
        case 'startReject':
          if (!staleNow.current && queue[now.index] !== undefined) {
            change((latest) => ({ ...latest, rejecting: true, reasons: [] }));
          }
          return;
        case 'confirmReject':
          return decide('reject');
        case 'cancelReject':
          return change((latest) => ({ ...latest, rejecting: false }));
        case 'toggleReason':
          return change((latest) => ({
            ...latest,
            reasons: latest.reasons.includes(intent.reason)
              ? latest.reasons.filter((r) => r !== intent.reason)
              : [...latest.reasons, intent.reason],
          }));
        case 'skip': {
          const next = nextUndecided(queue, now.outcomes, now.index);
          if (next !== null && next !== now.index) goTo(next);
          return;
        }
        case 'back':
          if (now.index > 0) goTo(now.index - 1);
          return;
        case 'togglePlay': {
          const element = video.current;
          if (!element) return;
          if (element.paused) void element.play?.()?.catch?.(() => undefined);
          else element.pause?.();
          return;
        }
        case 'toggleMute': {
          const element = video.current;
          if (element) element.muted = !element.muted;
          return;
        }
        case 'help':
          return setHelp((open) => !open);
      }
    },
    [decide, queue, change, goTo],
  );

  // As teclas valem em qualquer lugar da página, não só com o foco dentro do diálogo: se o botão focado some (a confirmação da
  // rejeição desmonta os motivos), o foco cai no corpo da página e o teclado precisa continuar funcionando (só teclado, §13.5).
  useEffect(() => {
    function onKeyDown(event: globalThis.KeyboardEvent) {
      // Num botão, no campo ou numa caixa de marcar, Enter e Espaço são do próprio controle (senão confirmaria duas vezes).
      const target = event.target instanceof Element ? event.target : null;
      const own = target?.closest('button, input, textarea, select, a, [role="button"]');
      const choosing = live.current.rejecting;
      if (own && (event.key === 'Enter' || event.key === ' ')) {
        if (!(choosing && event.key === 'Enter' && own.tagName === 'INPUT')) return;
      }
      const intent = intentForKey(event, choosing);
      if (!intent) return;
      event.preventDefault();
      run(intent);
    }
    document.addEventListener('keydown', onKeyDown);
    return () => document.removeEventListener('keydown', onKeyDown);
  }, [run]);

  const why = current?.reviewRequiredReason
    ? REVIEW_REQUIRED_LABEL[current.reviewRequiredReason]
    : null;
  const problems = (detail.data?.creative.checks ?? current?.checks ?? []).filter(
    (check) => check.result !== 'pass',
  );

  return (
    <dialog
      ref={dialog}
      data-testid="review-mode"
      aria-labelledby={titleId}
      onClose={onClose}
      onCancel={(event) => {
        // Esc com os motivos abertos só volta um passo; sem eles fecha a revisão.
        if (live.current.rejecting) {
          event.preventDefault();
          change((now) => ({ ...now, rejecting: false }));
        }
      }}
      className="m-0 h-dvh max-h-none w-screen max-w-none overflow-y-auto bg-bg p-0 text-text backdrop:bg-black"
    >
      <div className="mx-auto flex min-h-dvh w-full max-w-5xl flex-col gap-3 p-3 md:p-5">
        <header className="flex items-center justify-between gap-3">
          <div className="flex min-w-0 flex-col">
            <h2 id={titleId} className="text-base font-semibold">
              Revisão de vídeos
            </h2>
            <p data-testid="review-progress" className="num text-sm text-dim">
              {finished ? 'Fila concluída' : `Vídeo ${index + 1} de ${queue.length}`}
              {decided > 0 ? ` · ${decided} decidido${decided === 1 ? '' : 's'}` : ''}
            </p>
          </div>
          <div className="flex items-center gap-2">
            <Button
              size="sm"
              variant="ghost"
              aria-pressed={help}
              data-testid="review-help-toggle"
              onClick={() => setHelp((now) => !now)}
            >
              <Keyboard aria-hidden className="size-4" />
              Teclas
            </Button>
            <Button
              size="sm"
              variant="secondary"
              data-testid="review-close"
              onClick={() => dialog.current?.close()}
            >
              <X aria-hidden className="size-4" />
              Fechar
            </Button>
          </div>
        </header>

        <p role="status" aria-live="polite" className="sr-only">
          {announcement}
        </p>

        {stale ? (
          <p
            role="status"
            data-testid="review-stale"
            className="rounded-(--radius-control) border border-border bg-surface-2 px-3 py-2 text-sm"
          >
            Os dados podem estar atrasados: a conexão em tempo real caiu. As decisões ficam
            desativadas até ela voltar.
          </p>
        ) : null}

        {failed.length > 0 ? (
          <div
            role="alert"
            data-testid="review-errors"
            className="flex flex-col gap-1 rounded-(--radius-control) border border-attention px-3 py-2 text-sm"
          >
            {failed.map((id) => {
              const outcome = outcomes[id];
              const item = byId.get(id);
              return (
                <p key={id} className="flex flex-wrap items-center gap-2">
                  <span>
                    Não gravei a decisão de <span className="num">{item?.name ?? id}</span>:{' '}
                    {outcome?.kind === 'error' ? outcome.message : ''}
                  </span>
                  <Button
                    size="sm"
                    onClick={() => goTo(queue.indexOf(id))}
                    data-testid={`review-retry-${id}`}
                  >
                    Rever este vídeo
                  </Button>
                </p>
              );
            })}
          </div>
        ) : null}

        {help ? (
          <section
            aria-label="Teclas do modo revisão"
            data-testid="review-help"
            className="rounded-(--radius-card) border border-border bg-surface shadow-card p-3"
          >
            <ul className="grid gap-1 text-sm md:grid-cols-2">
              {SHORTCUTS.map((shortcut) => (
                <li key={shortcut.keys}>
                  <kbd className="num rounded border border-border px-1.5">{shortcut.keys}</kbd>{' '}
                  <span className="text-dim">{shortcut.meaning}</span>
                </li>
              ))}
            </ul>
          </section>
        ) : null}

        {finished || !current ? (
          <Finished counts={counts} onClose={() => dialog.current?.close()} />
        ) : (
          <div className="grid flex-1 gap-4 md:grid-cols-[minmax(0,20rem)_1fr]">
            <div className="flex flex-col items-center gap-2">
              <VideoPlayer ref={video} creativeId={current.id} name={current.name} autoPlay loop />
              {upcoming ? (
                // Já baixa o próximo enquanto o dono decide este (os clipes são curtos).
                <video
                  hidden
                  muted
                  preload="auto"
                  aria-hidden
                  data-testid="review-preload"
                  src={mediaUrl(upcoming)}
                />
              ) : null}
            </div>

            <div className="flex min-w-0 flex-col gap-3">
              <div className="flex flex-col gap-1.5">
                <p className="num break-all text-xs text-dim" data-testid="review-name">
                  {current.name}
                </p>
                <p className="text-lg leading-snug">“{current.hookLine}”</p>
                <p className="text-sm text-dim">
                  {splitAngle(current.angle).name} · {current.persona} · {current.setting} ·{' '}
                  {providerLabel(current.provider)} · {current.lengthSeconds} s
                </p>
                <div className="flex flex-wrap items-center gap-1.5">
                  {isSimulated(current) ? <SimulatedBadge /> : null}
                  <ChecksBadge checks={detail.data?.creative.checks ?? current.checks} />
                  <AuditBadge verdict={current.auditVerdict} issueCount={current.auditIssueCount} />
                </div>
                {why ? (
                  <p data-testid="review-why" className="text-sm">
                    {why}.
                  </p>
                ) : null}
                {detail.data?.visualSource === 'unavailable' ? (
                  <p className="text-sm text-working">
                    Ninguém olhou os quadros deste vídeo: confira o produto e o texto na tela.
                  </p>
                ) : null}
                {problems.length > 0 ? (
                  <ul data-testid="review-problems" className="flex flex-col gap-0.5 text-sm">
                    {problems.map((check) => (
                      <li key={check.id}>
                        <strong className="font-medium">{checkLabel(check.id)}</strong>{' '}
                        <span className="text-dim">
                          ({CHECK_RESULT_LABEL[check.result]}): {check.detail}
                        </span>
                      </li>
                    ))}
                  </ul>
                ) : null}
              </div>

              {rejecting ? (
                <div data-testid="review-reject" className="flex flex-col gap-3">
                  <ReasonChips
                    selected={reasons}
                    onToggle={(reason) => run({ kind: 'toggleReason', reason })}
                  />
                  <p className="text-xs text-dim">
                    Sem escolher nenhum vale “{REVIEW_REASON_LABEL.other}”.
                  </p>
                  <div className="flex flex-wrap gap-2">
                    <Button
                      ref={rejectConfirm}
                      variant="danger"
                      size="lg"
                      data-testid="review-reject-confirm"
                      disabled={stale}
                      onClick={() => run({ kind: 'confirmReject' })}
                    >
                      <ThumbsDown aria-hidden className="size-5" />
                      Rejeitar (Enter)
                    </Button>
                    <Button size="lg" onClick={() => run({ kind: 'cancelReject' })}>
                      Voltar (Esc)
                    </Button>
                  </div>
                </div>
              ) : (
                <div className="sticky bottom-0 -mx-3 flex flex-wrap gap-2 border-t border-border bg-bg p-3 md:static md:m-0 md:border-0 md:p-0">
                  <Button
                    variant="primary"
                    size="lg"
                    data-testid="review-approve"
                    disabled={stale}
                    onClick={() => run({ kind: 'approve' })}
                    className="flex-1 md:flex-none"
                  >
                    <ThumbsUp aria-hidden className="size-5" />
                    Aprovar (A)
                  </Button>
                  <Button
                    variant="secondary"
                    size="lg"
                    data-testid="review-reject-open"
                    disabled={stale}
                    onClick={() => run({ kind: 'startReject' })}
                    className="flex-1 md:flex-none"
                  >
                    <ThumbsDown aria-hidden className="size-5" />
                    Rejeitar (R)
                  </Button>
                  <Button size="lg" data-testid="review-skip" onClick={() => run({ kind: 'skip' })}>
                    <SkipForward aria-hidden className="size-5" />
                    Pular (S)
                  </Button>
                  <Button
                    size="lg"
                    data-testid="review-back"
                    disabled={index === 0}
                    onClick={() => run({ kind: 'back' })}
                  >
                    <ArrowLeft aria-hidden className="size-5" />
                    Voltar (←)
                  </Button>
                </div>
              )}
            </div>
          </div>
        )}
      </div>
    </dialog>
  );
}

function Finished({ counts, onClose }: { counts: ReturnType<typeof tally>; onClose: () => void }) {
  const approved = counts.approved;
  const rejected = counts.rejected;
  return (
    <section
      data-testid="review-finished"
      className="flex flex-col items-center gap-3 py-12 text-center"
    >
      <h3 className="text-lg font-semibold">Revisão concluída</h3>
      <p className="text-sm text-dim">
        {approved} aprovado{approved === 1 ? '' : 's'} · {rejected} rejeitado
        {rejected === 1 ? '' : 's'}
        {counts.sending > 0 ? ` · gravando ${counts.sending}…` : ''}
      </p>
      <Button variant="primary" size="lg" onClick={onClose}>
        Fechar
      </Button>
    </section>
  );
}
