'use client';

import type { ApprovalCard, ApprovalDecision, ApprovalDecisionResponse } from '@homefy/contracts';
import {
  ArrowLeft,
  CheckCircle2,
  CircleAlert,
  Clock,
  Fingerprint,
  Info,
  Loader2,
  Undo2,
} from 'lucide-react';
import Link from 'next/link';
import { useEffect, useId, useRef, useState } from 'react';
import { ApiError, errorMessage } from '@/lib/api';
import { SECTION_LABEL } from '@/lib/artifacts';
import {
  actionLabel,
  AUDIT_VERDICT_LABEL,
  DECISION_LABEL,
  formatBytes,
  formatRisk,
  isApprovalOnly,
  isOpen,
  proposalStatusLabel,
  VIA_LABEL,
} from '@/lib/decisions';
import { formatDateTime } from '@/lib/format';
import { labelOf } from '@/lib/lookup';
import { PROGRESS_TEXT, progressOf, type ProgressState } from '@/lib/publications';
import { selectIsStale, useJarvisStore } from '@/lib/store';
import { RiskBadge } from '../ui/badges';
import { Button } from '../ui/button';
import { EmptyState, ErrorState, Skeleton, StaleBanner } from '../ui/states';
import { Countdown } from './Countdown';
import { PolicyPanel } from './PolicyPanel';
import { useApprovalCard, useDecideApproval, useProposalDetail } from './queries';
import { RoundSummary } from './RoundSummary';

/** A tela de uma decisão (§13.3): o cartão inteiro e a resposta, com A, R e D no teclado. */
export function DecisionCardView({ code }: { code: number }) {
  const card = useApprovalCard(code);
  const stale = useJarvisStore(selectIsStale);
  // O que a resposta provocou mora aqui (não no painel): ao decidir, o cartão fecha e o painel some, mas o aviso fica, seja o
  // resultado, seja a recusa da Alfred (por exemplo, o cartão já tinha sido decidido em outro canal).
  const [notice, setNotice] = useState<Notice>(null);

  // Um pedido da paleta ("aprovar 214") que não chegou a armar nada (o cartão já foi decidido, a página falhou) não fica esperando
  // para armar a resposta numa visita futura: sai junto com a tela do cartão.
  useEffect(
    () => () => {
      const request = useJarvisStore.getState().armRequest;
      if (request?.code === code) useJarvisStore.getState().clearArmRequest();
    },
    [code],
  );

  return (
    <div className="mx-auto flex w-full max-w-3xl flex-col gap-5 p-4">
      <Link
        href="/decisions"
        className="inline-flex w-fit items-center gap-1.5 text-sm text-dim hover:text-text pointer-coarse:min-h-11 pointer-coarse:items-center"
      >
        <ArrowLeft aria-hidden className="size-4" />
        Decisões
      </Link>
      {stale ? <StaleBanner /> : null}

      {card.isPending ? (
        <div className="flex flex-col gap-3" data-testid="decision-loading" aria-busy>
          <Skeleton className="h-8 w-2/3" />
          <Skeleton className="h-24 w-full" />
          <Skeleton className="h-40 w-full" />
        </div>
      ) : card.isError ? (
        card.error instanceof ApiError && card.error.status === 404 ? (
          <EmptyState title="Decisão não encontrada">
            Este cartão não existe (ou o endereço está errado). Volte às Decisões e escolha outro.
          </EmptyState>
        ) : (
          <ErrorState error={card.error} onRetry={() => void card.refetch()} />
        )
      ) : (
        <>
          {notice?.kind === 'result' ? <Outcome result={notice.result} /> : null}
          {notice?.kind === 'error' ? (
            <p
              role="alert"
              data-testid="decision-error"
              className="rounded-(--radius-card) border border-border bg-surface-2 px-4 py-3 text-sm text-attention"
            >
              {notice.message}
            </p>
          ) : null}
          <Loaded
            card={card.data}
            stale={stale}
            onAttempt={() => setNotice(null)}
            onResult={(result) => setNotice({ kind: 'result', result })}
            onFailure={(message) => setNotice({ kind: 'error', message })}
          />
        </>
      )}
    </div>
  );
}

type Notice =
  { kind: 'result'; result: ApprovalDecisionResponse } | { kind: 'error'; message: string } | null;

interface AnswerHandlers {
  onAttempt: () => void;
  onResult: (result: ApprovalDecisionResponse) => void;
  onFailure: (message: string) => void;
}

function Loaded({
  card,
  stale,
  ...handlers
}: { card: ApprovalCard; stale: boolean } & AnswerHandlers) {
  return (
    <>
      <header className="flex flex-col gap-2">
        <h1 data-testid="decision-title" className="text-xl font-semibold">
          <span className="num text-dim">#{card.shortCode}</span> {actionLabel(card.actionType)}
        </h1>
        <div className="flex flex-wrap items-center gap-x-3 gap-y-1 text-sm text-dim">
          <span data-testid="decision-status" data-status={card.status}>
            {proposalStatusLabel(card)}
          </span>
          <RiskBadge risk={card.risk} />
          {card.product ? (
            <Link
              href={`/pipeline/${card.product.id}`}
              data-testid="decision-product"
              className="text-text underline-offset-2 hover:underline"
            >
              {card.product.title}
            </Link>
          ) : null}
        </div>
      </header>

      <section aria-labelledby="o-que" className="flex flex-col gap-2">
        <h2 id="o-que" className="text-base font-medium">
          O que será feito
        </h2>
        <Summary card={card} />
      </section>

      <section aria-labelledby="por-que" className="flex flex-col gap-2">
        <h2 id="por-que" className="text-base font-medium">
          Por quê
        </h2>
        <p data-testid="decision-rationale" className="text-sm">
          {card.rationale}
        </p>
        <p className="text-xs text-dim">
          Texto escrito pelo sistema ao montar a proposta; ele não decide nada.
        </p>
      </section>

      <PolicyPanel decisions={card.policy} />

      <section aria-labelledby="valor-prazo" className="flex flex-col gap-2">
        <h2 id="valor-prazo" className="text-base font-medium">
          Valor em risco e prazo
        </h2>
        <dl className="grid grid-cols-[auto_1fr] gap-x-4 gap-y-1.5 text-sm">
          <dt className="text-dim">Valor em risco</dt>
          <dd data-testid="decision-risk" className="num">
            {formatRisk(card)}
          </dd>
          <dt className="text-dim">Prazo</dt>
          <dd className="flex flex-wrap items-center gap-x-2">
            <time dateTime={card.expiresAt} className="num">
              {formatDateTime(card.expiresAt)}
            </time>
            {isOpen(card) ? <Countdown expiresAt={card.expiresAt} /> : null}
          </dd>
          <dt className="text-dim">Pedido em</dt>
          <dd className="num">{formatDateTime(card.requestedAt)}</dd>
          {isOpen(card) ? (
            <>
              <dt className="text-dim">Adiamentos que restam</dt>
              <dd data-testid="decision-defers" className="num">
                {card.defersLeft}
              </dd>
            </>
          ) : null}
        </dl>
      </section>

      {isOpen(card) ? (
        <AnswerPanel card={card} disabled={stale} {...handlers} />
      ) : (
        <>
          <Answered card={card} />
          {isApprovalOnly(card.actionType) ? (
            <RoundReleased card={card} />
          ) : (
            <ExecutionProgress card={card} />
          )}
        </>
      )}
    </>
  );
}

const PROGRESS_ICON = {
  waiting: Clock,
  running: Loader2,
  done: CheckCircle2,
  failed: CircleAlert,
  reverted: Undo2,
} as const satisfies Record<ProgressState, unknown>;

/**
 * O andamento da execução depois de a proposta ser liberada (§13.3, M3): esperando o executor, escrevendo na loja, concluída,
 * falhou (com o motivo que o executor gravou) ou revertida. O estado vem do cartão e da ação do executor; as duas consultas
 * se releem sozinhas com os eventos `action.*`. Quem escreve é o executor: aqui só se mostra (INV-001).
 */
function ExecutionProgress({ card }: { card: ApprovalCard }) {
  const waiting = progressOf(card.status, null);
  const detail = useProposalDetail(card.proposalId, waiting !== null);
  if (waiting === null) return null;

  const action = detail.data?.action ?? null;
  const state = progressOf(card.status, action) ?? waiting;
  const Icon = PROGRESS_ICON[state];
  return (
    <section
      aria-labelledby="execucao"
      data-testid="execution"
      data-state={state}
      className="flex flex-col gap-2"
    >
      <h2 id="execucao" className="text-base font-medium">
        Execução
      </h2>
      <p role="status" data-testid="execution-text" className="flex items-start gap-2 text-sm">
        <Icon
          aria-hidden
          className={`mt-0.5 size-4 shrink-0 ${
            state === 'done' ? 'text-ok' : state === 'failed' ? 'text-attention' : 'text-working'
          } ${state === 'running' ? 'animate-spin motion-reduce:animate-none' : ''}`}
        />
        <span>{PROGRESS_TEXT[state]}</span>
      </p>
      {state === 'failed' && action?.error ? (
        <p role="alert" data-testid="execution-error" className="text-sm">
          {action.error}
        </p>
      ) : null}
      {action ? (
        <p data-testid="execution-times" className="text-xs text-dim">
          Começou em <span className="num">{formatDateTime(action.startedAt)}</span>
          {action.finishedAt ? (
            <>
              {' '}
              e terminou em <span className="num">{formatDateTime(action.finishedAt)}</span>
            </>
          ) : null}
          .
        </p>
      ) : null}
      {card.product ? (
        <Link
          href={`/pipeline/${card.product.id}?aba=publicacoes`}
          data-testid="execution-link"
          className="inline-flex w-fit items-center text-sm underline-offset-2 hover:underline pointer-coarse:min-h-11"
        >
          Ver na aba Publicações, com o estado de antes e o botão Reverter
        </Link>
      ) : null}
    </section>
  );
}

/**
 * O que acontece depois de aprovar a rodada de criativos (ADR-043): a aprovação É o efeito, então não há executor a esperar. Os vídeos
 * começam na mesma execução e a revisão é na tela Criativos do produto.
 */
function RoundReleased({ card }: { card: ApprovalCard }) {
  if (card.status !== 'approved') return null;
  return (
    <section
      aria-labelledby="rodada-liberada"
      data-testid="round-released"
      className="flex flex-col gap-2"
    >
      <h2 id="rodada-liberada" className="text-base font-medium">
        Rodada liberada
      </h2>
      <p role="status" className="flex items-start gap-2 text-sm">
        <CheckCircle2 aria-hidden className="mt-0.5 size-4 shrink-0 text-ok" />
        <span>
          Os vídeos desta rodada começam agora. Cada um passa pelos seus três tetos de gasto, pelas
          checagens e pelo Auditor, e os que chegam a você ficam na tela Criativos.
        </span>
      </p>
      {card.product ? (
        <Link
          href={`/creatives/${card.product.id}`}
          data-testid="round-creatives-link"
          className="inline-flex w-fit items-center text-sm underline-offset-2 hover:underline pointer-coarse:min-h-11"
        >
          Abrir os criativos deste produto
        </Link>
      ) : null}
    </section>
  );
}

function Summary({ card }: { card: ApprovalCard }) {
  const { summary } = card;
  if (summary.kind === 'creative_round') {
    return <RoundSummary summary={summary} productId={card.product?.id ?? null} />;
  }
  if (summary.kind !== 'publish_page') {
    return (
      <p className="text-sm text-dim">
        Esta ação não tem um resumo próprio: veja o motivo e o resultado da política abaixo.
      </p>
    );
  }
  return (
    <>
      <ul data-testid="decision-summary" className="flex flex-col gap-1 text-sm">
        <li>
          <span className="text-dim">Página (HTML): </span>
          <span className="num">
            {summary.bytes === null ? 'não foi possível ler' : formatBytes(summary.bytes)}
          </span>
        </li>
        <li>
          <span className="text-dim">Seções: </span>
          {summary.sections.length > 0
            ? summary.sections.map((section) => labelOf(SECTION_LABEL, section)).join(', ')
            : '—'}
        </li>
        <li>
          <span className="text-dim">Auditor: </span>
          {AUDIT_VERDICT_LABEL[summary.verdict]}
          {summary.verdict === 'NONE' ? null : (
            <span className="num">
              {' '}
              · {summary.issueCount} {summary.issueCount === 1 ? 'problema' : 'problemas'}
            </span>
          )}
        </li>
      </ul>
      {card.product ? (
        <Link
          href={`/pipeline/${card.product.id}?aba=pagina&versao=${summary.htmlArtifactId}`}
          className="inline-flex w-fit items-center text-sm underline-offset-2 hover:underline pointer-coarse:min-h-11"
        >
          Ver a página e os fatos que sustentam cada frase
        </Link>
      ) : null}
    </>
  );
}

/** Depois de respondida (por você, pela política ou pelo prazo): o que aconteceu, quando e por onde. */
function Answered({ card }: { card: ApprovalCard }) {
  return (
    <section aria-labelledby="resposta" className="flex flex-col gap-2">
      <h2 id="resposta" className="text-base font-medium">
        Resposta
      </h2>
      <p data-testid="decision-answer" className="text-sm">
        {card.decision
          ? `${DECISION_LABEL[card.decision]}${card.decidedVia ? ` pelo ${VIA_LABEL[card.decidedVia]}` : ''}${
              card.decidedAt ? ` em ${formatDateTime(card.decidedAt)}` : ''
            }.`
          : `Sem resposta sua. ${proposalStatusLabel(card)}.`}
      </p>
      {card.note ? (
        <p className="text-sm text-dim">
          Sua observação: <span className="text-text">{card.note}</span>
        </p>
      ) : null}
    </section>
  );
}

const ARMED_TEXT: Record<ApprovalDecision, string> = {
  approve: 'Aprovar esta decisão? A política confere os números de novo antes de deixá-la andar.',
  reject: 'Rejeitar esta decisão? Nada será feito.',
  defer: 'Adiar esta decisão? Ela volta a esperar você, com um novo prazo.',
};
const CONFIRM_TEXT: Record<ApprovalDecision, string> = {
  approve: 'Confirmar aprovação',
  reject: 'Confirmar rejeição',
  defer: 'Confirmar adiamento',
};
const KEYS: Record<string, ApprovalDecision> = { a: 'approve', r: 'reject', d: 'defer' };

/** A resposta que um pedido da paleta arma neste cartão, ou `null` se não vale (outro cartão, dados atrasados, sem adiamentos). */
function armedBy(
  request: { code: number; decision: ApprovalDecision } | null,
  code: number,
  canDefer: boolean,
  disabled: boolean,
): ApprovalDecision | null {
  if (!request || request.code !== code || disabled) return null;
  if (request.decision === 'defer' && !canDefer) return null;
  return request.decision;
}

/**
 * Aprovar, Rejeitar e Adiar. A, R e D no teclado ARMAM a resposta (abrem a confirmação com o foco no botão), nunca respondem
 * sozinhas: aprovar não tem "desfazer" (§13.3), então uma tecla solta não decide nada. Enter no botão confirma; Esc desarma.
 * Com os dados possivelmente atrasados (a conexão em tempo real caiu), os botões ficam desativados (§12.2).
 */
function AnswerPanel({
  card,
  disabled,
  onAttempt,
  onResult,
  onFailure,
}: { card: ApprovalCard; disabled: boolean } & AnswerHandlers) {
  const decide = useDecideApproval(card.shortCode);
  const canDefer = card.defersLeft > 0;
  // Se a paleta pediu esta resposta ("aprovar 214"), a tela já abre com ela ARMADA, esperando a confirmação (G-98). Com os dados
  // possivelmente atrasados nada é armado (§12.2), e "adiar" sem adiamentos sobrando também não.
  const [armed, setArmed] = useState<ApprovalDecision | null>(() =>
    armedBy(useJarvisStore.getState().armRequest, card.shortCode, canDefer, disabled),
  );
  const [note, setNote] = useState('');
  const confirm = useRef<HTMLButtonElement>(null);
  const noteId = useId();
  const busy = decide.isPending;
  const locked = disabled || busy;

  useEffect(() => {
    const { armRequest, clearArmRequest } = useJarvisStore.getState();
    if (armRequest?.code === card.shortCode) clearArmRequest(); // o que valia já entrou no estado inicial
    // Com a tela já aberta neste cartão, o pedido chega depois: é um evento, e o dono ainda confirma.
    return useJarvisStore.subscribe((state, previous) => {
      const request = state.armRequest;
      if (!request || request === previous.armRequest || request.code !== card.shortCode) return;
      state.clearArmRequest();
      setArmed(armedBy(request, card.shortCode, canDefer, disabled));
    });
  }, [card.shortCode, canDefer, disabled]);

  useEffect(() => {
    if (locked) return;
    const onKey = (event: KeyboardEvent) => {
      if (event.metaKey || event.ctrlKey || event.altKey) return;
      if (event.key === 'Escape') {
        setArmed(null);
        return;
      }
      const target = event.target as HTMLElement | null;
      // Digitando a observação (ou usando um controle que usa letras), as teclas são do campo.
      if (target?.closest('input, textarea, select, [contenteditable="true"]')) return;
      const decision = KEYS[event.key.toLowerCase()];
      if (!decision || (decision === 'defer' && !canDefer)) return;
      event.preventDefault();
      setArmed(decision);
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [locked, canDefer]);

  useEffect(() => {
    if (armed) confirm.current?.focus();
  }, [armed]);

  function send() {
    if (!armed) return;
    onAttempt();
    decide.mutate(
      { decision: armed, note: note.trim() },
      {
        onSuccess: (response) => {
          setArmed(null);
          setNote('');
          onResult(response);
        },
        onError: (error) => onFailure(errorMessage(error)),
      },
    );
  }

  return (
    <section aria-labelledby="responder" className="flex flex-col gap-3">
      <h2 id="responder" className="text-base font-medium">
        Sua resposta
      </h2>
      {card.strongRequired ? (
        <p className="flex items-start gap-2 text-sm text-dim">
          <Fingerprint aria-hidden className="mt-0.5 size-4 shrink-0" />O valor em risco é alto:
          para aprovar, o aparelho vai pedir a sua passkey (biometria).
        </p>
      ) : null}
      {disabled ? (
        <p
          data-testid="decision-disabled"
          className="flex items-start gap-2 text-sm text-attention"
        >
          <Info aria-hidden className="mt-0.5 size-4 shrink-0" />
          As respostas ficam desativadas enquanto a conexão em tempo real estiver fora: os números
          podem estar atrasados.
        </p>
      ) : null}

      <div className="flex flex-wrap gap-2">
        <Button
          variant="primary"
          data-testid="decision-approve"
          aria-keyshortcuts="A"
          aria-pressed={armed === 'approve'}
          disabled={locked}
          onClick={() => setArmed('approve')}
        >
          Aprovar <kbd className="num text-xs">A</kbd>
        </Button>
        <Button
          data-testid="decision-reject"
          aria-keyshortcuts="R"
          aria-pressed={armed === 'reject'}
          disabled={locked}
          onClick={() => setArmed('reject')}
        >
          Rejeitar <kbd className="num text-xs opacity-70">R</kbd>
        </Button>
        <Button
          data-testid="decision-defer"
          aria-keyshortcuts="D"
          aria-pressed={armed === 'defer'}
          disabled={locked || !canDefer}
          title={canDefer ? undefined : 'Os adiamentos deste cartão acabaram.'}
          onClick={() => setArmed('defer')}
        >
          Adiar <kbd className="num text-xs opacity-70">D</kbd>
        </Button>
      </div>

      {armed ? (
        <div
          role="group"
          aria-label="Confirmar a resposta"
          data-testid="decision-confirm-panel"
          className="flex flex-col gap-3 rounded-(--radius-card) border border-border bg-surface-2 p-4"
        >
          <p className="text-sm font-medium">{ARMED_TEXT[armed]}</p>
          <div className="flex flex-col gap-1">
            <label htmlFor={noteId} className="text-sm">
              Observação <span className="text-dim">(opcional; fica no Ledger)</span>
            </label>
            <textarea
              id={noteId}
              data-testid="decision-note"
              value={note}
              maxLength={500}
              rows={2}
              onChange={(event) => setNote(event.target.value)}
              className="rounded-(--radius-control) border border-border bg-bg px-3 py-2 text-sm"
            />
          </div>
          <div className="flex flex-wrap gap-2">
            <Button
              ref={confirm}
              variant={armed === 'reject' ? 'danger' : 'primary'}
              data-testid="decision-confirm"
              disabled={locked}
              onClick={send}
            >
              {busy ? 'Enviando…' : CONFIRM_TEXT[armed]}
            </Button>
            <Button
              variant="ghost"
              data-testid="decision-cancel"
              disabled={busy}
              onClick={() => setArmed(null)}
            >
              Cancelar <kbd className="num text-xs opacity-70">Esc</kbd>
            </Button>
          </div>
        </div>
      ) : null}
    </section>
  );
}

/** O que a resposta provocou. `voided` não é erro: é a política segurando uma aprovação que ficou velha (§9.4). */
function Outcome({ result }: { result: ApprovalDecisionResponse }) {
  const base = 'rounded-(--radius-card) border border-border bg-surface-2 px-4 py-3 text-sm';
  switch (result.outcome) {
    case 'approved':
      return (
        <p role="status" data-testid="decision-outcome" data-outcome="approved" className={base}>
          Aprovada. A política conferiu os números de novo e a proposta segue para o executor, que
          confere mais uma vez antes de agir.
        </p>
      );
    case 'rejected':
      return (
        <p role="status" data-testid="decision-outcome" data-outcome="rejected" className={base}>
          Rejeitada. Nada será feito.
        </p>
      );
    case 'deferred':
      return (
        <p role="status" data-testid="decision-outcome" data-outcome="deferred" className={base}>
          Adiada. O cartão volta a esperar você até{' '}
          <time dateTime={result.expiresAt} className="num">
            {formatDateTime(result.expiresAt)}
          </time>
          .
        </p>
      );
    case 'voided':
      return (
        <div role="alert" data-testid="decision-outcome" data-outcome="voided" className={base}>
          <p className="font-medium text-attention">Sua aprovação foi anulada.</p>
          <p className="mt-1">
            A política rodou de novo com os números de agora e negou
            {result.reason ? `: ${result.reason}` : '.'} Nada será executado.
          </p>
          {result.ruleIds.length > 0 ? (
            <p className="mt-1 text-xs text-dim">Regras: {result.ruleIds.join(', ')}.</p>
          ) : null}
        </div>
      );
  }
}
