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
import { ApiError } from '@/lib/api';
import { SECTION_LABEL } from '@/lib/artifacts';
import {
  actionLabel,
  AUDIT_VERDICT_LABEL,
  cardOffersAdjust,
  DECISION_LABEL,
  decisionErrorMessage,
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
import type { RevisionDecisionResponse } from '@/lib/learning';
import { LessonAnswer, LessonDecided, LessonOutcome, LessonSummary } from '../learning/LessonCard';
import { REVISION_QUESTION } from '@/lib/revision-labels';
import { ReportFailure } from '../learning/ReportFailure';
import { AssetSummary } from './AssetSummary';
import { CompetitorSummary } from './CompetitorSummary';
import { Countdown } from './Countdown';
import { OutcomeSummary } from './OutcomeSummary';
import { PolicyPanel } from './PolicyPanel';
import { useApprovalCard, useDecideApproval, useProposalDetail } from './queries';
import { RoundSummary } from './RoundSummary';
import { TestCutoffSummary } from './TestCutoffSummary';
import { RetentionReplySummary } from './RetentionReplySummary';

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
          {notice?.kind === 'lesson' ? <LessonOutcome result={notice.result} /> : null}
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
            onLesson={(result) => setNotice({ kind: 'lesson', result })}
            onFailure={(message) => setNotice({ kind: 'error', message })}
          />
        </>
      )}
    </div>
  );
}

type Notice =
  | { kind: 'result'; result: ApprovalDecisionResponse }
  | { kind: 'lesson'; result: RevisionDecisionResponse }
  | { kind: 'error'; message: string }
  | null;

interface AnswerHandlers {
  onAttempt: () => void;
  onResult: (result: ApprovalDecisionResponse) => void;
  /** A resposta ao cartão "Aprender isto?" (M11): aplicar, não, ajustar, desfazer. */
  onLesson: (result: RevisionDecisionResponse) => void;
  onFailure: (message: string) => void;
}

function Loaded({
  card,
  stale,
  ...handlers
}: { card: ApprovalCard; stale: boolean } & AnswerHandlers) {
  const choice = useCompetitorChoice(card);
  return (
    <>
      <header className="flex flex-col gap-2">
        <h1 data-testid="decision-title" className="text-xl font-semibold">
          <span className="num text-dim">#{card.shortCode}</span>{' '}
          {card.summary.kind === 'agent_revision'
            ? REVISION_QUESTION[card.summary.revisionKind]
            : actionLabel(card.actionType)}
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
        <Summary card={card} choice={choice} />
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

      {card.summary.kind === 'agent_revision' ? (
        isOpen(card) ? (
          <LessonAnswer
            summary={card.summary}
            disabled={stale}
            onResult={handlers.onLesson}
            onFailure={handlers.onFailure}
          />
        ) : (
          <>
            <Answered card={card} />
            <LessonDecided
              card={card}
              summary={card.summary}
              onResult={handlers.onLesson}
              onFailure={handlers.onFailure}
            />
          </>
        )
      ) : isOpen(card) ? (
        <AnswerPanel card={card} disabled={stale} choice={choice} {...handlers} />
      ) : (
        <>
          <Answered card={card} />
          {isApprovalOnly(card.actionType) ? (
            <ApprovalOnlyReleased card={card} />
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
 * O que acontece depois de aprovar uma ação só de aprovação (ADR-043): a aprovação É o efeito, então não há executor a esperar.
 * Rodada de criativos: os vídeos começam na mesma execução e a revisão é na tela Criativos do produto. Concorrentes: só as
 * páginas marcadas serão lidas.
 */
function ApprovalOnlyReleased({ card }: { card: ApprovalCard }) {
  if (card.status !== 'approved') return null;
  if (card.actionType === 'product.resolve_outcome') {
    return (
      <section
        aria-labelledby="execucao-repetida"
        data-testid="outcome-retried"
        className="flex flex-col gap-2"
      >
        <h2 id="execucao-repetida" className="text-base font-medium">
          Execução pedida de novo
        </h2>
        <p role="status" className="flex items-start gap-2 text-sm">
          <CheckCircle2 aria-hidden className="mt-0.5 size-4 shrink-0 text-ok" />
          <span>
            O orquestrador vai repetir o passo que parou. Se ainda faltar o dado, ele para de novo e
            abre outro cartão.
          </span>
        </p>
        {card.product ? (
          <Link
            href={`/pipeline/${card.product.id}?aba=execucoes`}
            data-testid="outcome-run-link"
            className="inline-flex w-fit items-center text-sm underline-offset-2 hover:underline pointer-coarse:min-h-11"
          >
            Acompanhar na aba Execuções
          </Link>
        ) : null}
      </section>
    );
  }
  if (card.actionType === 'agent.owner_decision') {
    return (
      <p
        role="status"
        data-testid="owner-decision-recorded"
        className="flex items-start gap-2 text-sm"
      >
        <CheckCircle2 aria-hidden className="mt-0.5 size-4 shrink-0 text-ok" />
        <span>Decisão registrada. Nada foi executado: o agente só propôs.</span>
      </p>
    );
  }
  if (card.actionType === 'research.approve_competitors') {
    return (
      <section
        aria-labelledby="concorrentes-liberados"
        data-testid="competitors-released"
        className="flex flex-col gap-2"
      >
        <h2 id="concorrentes-liberados" className="text-base font-medium">
          Concorrentes liberados
        </h2>
        <p role="status" className="flex items-start gap-2 text-sm">
          <CheckCircle2 aria-hidden className="mt-0.5 size-4 shrink-0 text-ok" />
          <span>Só as páginas que você marcou serão lidas.</span>
        </p>
        {card.product ? (
          <Link
            href={`/pipeline/${card.product.id}`}
            data-testid="competitors-product-link"
            className="inline-flex w-fit items-center text-sm underline-offset-2 hover:underline pointer-coarse:min-h-11"
          >
            Abrir o produto
          </Link>
        ) : null}
      </section>
    );
  }
  if (card.actionType === 'page.approve_assets') {
    return (
      <section
        aria-labelledby="imagens-liberadas"
        data-testid="assets-released"
        className="flex flex-col gap-2"
      >
        <h2 id="imagens-liberadas" className="text-base font-medium">
          Imagens liberadas
        </h2>
        <p role="status" className="flex items-start gap-2 text-sm">
          <CheckCircle2 aria-hidden className="mt-0.5 size-4 shrink-0 text-ok" />
          <span>
            Só as imagens que você marcou entram na página. Todas ficam na Biblioteca, com download.
          </span>
        </p>
        <Link
          href="/biblioteca"
          data-testid="assets-library-link"
          className="inline-flex w-fit items-center text-sm underline-offset-2 hover:underline pointer-coarse:min-h-11"
        >
          Abrir a Biblioteca
        </Link>
      </section>
    );
  }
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

/** A entrega de agente por trás do cartão (a página, o brief, a lista, a cópia das imagens): o "Reportar falha" dela (M11). */
function deliveryOf(summary: ApprovalCard['summary']): string | null {
  switch (summary.kind) {
    case 'publish_page':
      return summary.htmlArtifactId;
    case 'creative_round':
      return summary.briefArtifactId;
    case 'competitor_set':
      return summary.candidatesArtifactId;
    case 'asset_set':
      return summary.copyArtifactId;
    default:
      return null;
  }
}

function Summary({ card, choice }: { card: ApprovalCard; choice: CompetitorChoice }) {
  const delivery = deliveryOf(card.summary);
  // Num cartão de entrega aberto (ADR-055 §2), o "Ajustar" vive junto de Aprovar/Adiar (no painel de resposta); aqui ele só aparece no cartão já
  // decidido ou numa seleção (concorrentes, imagens), para não duplicar.
  const inAnswerPanel = isOpen(card) && cardOffersAdjust(card.actionType);
  return (
    <>
      <SummaryBody card={card} choice={choice} />
      {delivery && !inAnswerPanel ? (
        <ReportFailure
          kind="artifact"
          id={delivery}
          label="A entrega deste cartão"
          testId="decision"
        />
      ) : null}
    </>
  );
}

function SummaryBody({ card, choice }: { card: ApprovalCard; choice: CompetitorChoice }) {
  const { summary } = card;
  if (summary.kind === 'agent_revision') return <LessonSummary summary={summary} />;
  if (summary.kind === 'agent_proposal') return <AgentProposalSummary summary={summary} />;
  if (summary.kind === 'outcome') {
    return <OutcomeSummary summary={summary} productId={card.product?.id ?? null} />;
  }
  if (summary.kind === 'test_cutoff') {
    return <TestCutoffSummary summary={summary} />;
  }
  if (summary.kind === 'retention_reply') {
    return <RetentionReplySummary summary={summary} />;
  }
  if (summary.kind === 'creative_round') {
    return <RoundSummary summary={summary} productId={card.product?.id ?? null} />;
  }
  if (summary.kind === 'competitor_set') {
    // Aberto, o dono marca; decidido, é só a lista (a escolha que valeu aparece em "Resposta").
    return isOpen(card) ? (
      <CompetitorSummary summary={summary} checked={choice.checked ?? []} onChange={choice.set} />
    ) : (
      <CompetitorSummary summary={summary} />
    );
  }
  if (summary.kind === 'asset_set') {
    return isOpen(card) ? (
      <AssetSummary summary={summary} checked={choice.checked ?? []} onChange={choice.set} />
    ) : (
      <AssetSummary summary={summary} />
    );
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
      {/* M12 (ADR-054 ponto 6): as imagens entram com a página; o dono as vê AQUI, ao aprovar a página (a porta 3 foi unida à porta 4). */}
      {summary.assets === null ? (
        <p role="alert" data-testid="publish-assets-unreadable" className="text-sm text-attention">
          As imagens da página não puderam ser lidas.
        </p>
      ) : summary.assets.length === 0 ? (
        <p data-testid="publish-assets-none" className="text-sm text-dim">
          A página segue só com as fotos do produto (nenhuma imagem gerada).
        </p>
      ) : (
        <section
          aria-labelledby="imagens-da-pagina"
          data-testid="publish-assets"
          className="flex flex-col gap-2"
        >
          <h3 id="imagens-da-pagina" className="text-sm font-medium">
            Imagens que entram com a página ({summary.assets.length})
          </h3>
          <AssetSummary summary={{ assets: summary.assets }} />
        </section>
      )}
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
      <ChosenCompetitors card={card} />
      <ChosenAssets card={card} />
      {card.note ? (
        <p className="text-sm text-dim">
          Sua observação: <span className="text-text">{card.note}</span>
        </p>
      ) : null}
    </section>
  );
}

/**
 * Quais concorrentes o dono marcou, depois de aprovar o cartão (`selection` vem do cartão; `null` é "todos os listados").
 * Só texto, sem caixas: a escolha já foi para o Ledger.
 */
function ChosenCompetitors({ card }: { card: ApprovalCard }) {
  const { summary } = card;
  if (summary.kind !== 'competitor_set' || card.decision !== 'approve') return null;
  const listed = summary.competitors ?? [];
  const names =
    card.selection === null
      ? null
      : card.selection.flatMap((number) => {
          const competitor = listed[number - 1];
          return competitor ? [`${number}. ${competitor.name}`] : [`${number}`];
        });
  return (
    <div data-testid="competitors-chosen" className="text-sm">
      <p className="text-dim">Concorrentes escolhidos:</p>
      {names === null ? (
        <p data-testid="competitors-chosen-all">Todos os listados</p>
      ) : (
        <ul className="flex flex-col gap-0.5">
          {names.map((name) => (
            <li key={name} data-testid="competitors-chosen-item" className="break-words">
              {name}
            </li>
          ))}
        </ul>
      )}
    </div>
  );
}

/** Quais imagens o dono marcou, depois de aprovar o cartão dos ativos (`null` é "todas as listadas"). Só texto, sem caixas. */
function ChosenAssets({ card }: { card: ApprovalCard }) {
  const { summary } = card;
  if (summary.kind !== 'asset_set' || card.decision !== 'approve') return null;
  const listed = summary.assets ?? [];
  const names =
    card.selection === null
      ? null
      : card.selection.flatMap((number) => {
          const asset = listed[number - 1];
          return asset ? [`${number}. ${asset.slot}`] : [`${number}`];
        });
  return (
    <div data-testid="assets-chosen" className="text-sm">
      <p className="text-dim">Imagens escolhidas:</p>
      {names === null ? (
        <p data-testid="assets-chosen-all">Todas as listadas</p>
      ) : (
        <ul className="flex flex-col gap-0.5">
          {names.map((name) => (
            <li key={name} data-testid="assets-chosen-item" className="break-words">
              {name}
            </li>
          ))}
        </ul>
      )}
    </div>
  );
}

/**
 * A escolha do dono no cartão de concorrentes (D-20) e no dos ativos da página (M5b). Guarda os DESMARCADOS (tudo começa marcado, e uma lista nova relida não
 * deixa número fora do cartão); `checked` são os marcados, de 1 em diante e em ordem, ou `null` se o cartão não tem escolha.
 * `approveHint` diz por que Aprovar não pode: nenhum marcado, lista vazia ou ilegível (INV-011: sem dados, a ação não acontece).
 */
interface CompetitorChoice {
  checked: number[] | null;
  set: (checked: number[]) => void;
  approveHint: string | null;
}

function useCompetitorChoice(card: ApprovalCard): CompetitorChoice {
  const [unchecked, setUnchecked] = useState<number[]>([]);
  const { summary } = card;
  if (summary.kind === 'asset_set') {
    if (summary.assets === null) {
      return {
        checked: null,
        set: () => undefined,
        approveHint: 'Sem as imagens não dá para aprovar. Rejeite ou adie.',
      };
    }
    const all = summary.assets.map((_, index) => index + 1);
    const checked = all.filter((number) => !unchecked.includes(number));
    return {
      checked,
      set: (next) => setUnchecked(all.filter((number) => !next.includes(number))),
      approveHint:
        all.length === 0
          ? 'Não há imagens. Rejeite ou adie.'
          : checked.length === 0
            ? 'Marque ao menos uma ou rejeite.'
            : null,
    };
  }
  if (summary.kind !== 'competitor_set') {
    return { checked: null, set: () => undefined, approveHint: null };
  }
  if (summary.competitors === null) {
    return {
      checked: null,
      set: () => undefined,
      approveHint: 'Sem a lista não dá para aprovar. Rejeite ou adie.',
    };
  }
  const all = summary.competitors.map((_, index) => index + 1);
  const checked = all.filter((number) => !unchecked.includes(number));
  return {
    checked,
    set: (next) => setUnchecked(all.filter((number) => !next.includes(number))),
    approveHint:
      all.length === 0
        ? 'A lista está vazia. Rejeite ou adie.'
        : checked.length === 0
          ? 'Marque ao menos um ou rejeite.'
          : null,
  };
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
  canApprove = true,
): ApprovalDecision | null {
  if (!request || request.code !== code || disabled) return null;
  if (request.decision === 'defer' && !canDefer) return null;
  if (request.decision === 'approve' && !canApprove) return null;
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
  choice,
}: { card: ApprovalCard; disabled: boolean; choice: CompetitorChoice } & AnswerHandlers) {
  const decide = useDecideApproval(card.shortCode);
  const canDefer = card.defersLeft > 0;
  const canApprove = choice.approveHint === null;
  // "Aprovar ou Ajustar" (ADR-055 §2): numa entrega, não há "Rejeitar" — o dono aprova, ajusta (o agente refaz) ou adia.
  const adjust = cardOffersAdjust(card.actionType);
  const canReject = !adjust;
  const adjustDelivery = adjust ? deliveryOf(card.summary) : null;
  const hintId = useId();
  // Se a paleta pediu esta resposta ("aprovar 214"), a tela já abre com ela ARMADA, esperando a confirmação (G-98). Com os dados
  // possivelmente atrasados nada é armado (§12.2), e "adiar" sem adiamentos sobrando também não.
  const [armedState, setArmed] = useState<ApprovalDecision | null>(() =>
    armedBy(useJarvisStore.getState().armRequest, card.shortCode, canDefer, disabled, canApprove),
  );
  // Aprovar sem nenhum concorrente marcado não arma: se o dono desmarcou tudo com a confirmação aberta, ela fecha.
  const armed = armedState === 'approve' && !canApprove ? null : armedState;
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
      setArmed(armedBy(request, card.shortCode, canDefer, disabled, canApprove));
    });
  }, [card.shortCode, canDefer, disabled, canApprove]);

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
      if (decision === 'approve' && !canApprove) return;
      if (decision === 'reject' && !canReject) return; // numa entrega não há Rejeitar (ADR-055 §2)
      event.preventDefault();
      setArmed(decision);
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [locked, canDefer, canApprove, canReject]);

  useEffect(() => {
    if (armed) confirm.current?.focus();
  }, [armed]);

  function send() {
    if (!armed) return;
    onAttempt();
    decide.mutate(
      // Só a aprovação leva a escolha (os marcados, de 1 em diante, em ordem); rejeitar e adiar nunca.
      {
        decision: armed,
        note: note.trim(),
        ...(armed === 'approve' && choice.checked ? { selection: choice.checked } : {}),
      },
      {
        onSuccess: (response) => {
          setArmed(null);
          setNote('');
          onResult(response);
        },
        onError: (error) => onFailure(decisionErrorMessage(error)),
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
          disabled={locked || !canApprove}
          aria-describedby={canApprove ? undefined : hintId}
          onClick={() => setArmed('approve')}
        >
          Aprovar <kbd className="num text-xs">A</kbd>
        </Button>
        {canReject ? (
          <Button
            data-testid="decision-reject"
            aria-keyshortcuts="R"
            aria-pressed={armed === 'reject'}
            disabled={locked}
            onClick={() => setArmed('reject')}
          >
            Rejeitar <kbd className="num text-xs opacity-70">R</kbd>
          </Button>
        ) : adjustDelivery ? (
          // "Ajustar" segue o caminho de "Reportar falha" (ADR-049/ADR-055): o agente refaz com a sua observação.
          <ReportFailure
            kind="artifact"
            id={adjustDelivery}
            label="Esta entrega"
            testId="decision-adjust"
          />
        ) : null}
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

      {canApprove ? null : (
        <p id={hintId} data-testid="decision-approve-hint" className="text-sm text-attention">
          {choice.approveHint}
        </p>
      )}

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

/**
 * A decisão que um agente criado na tela Agentes pede (T-1109): o que ele propõe, as três linhas para você, a evidência e as premissas. Texto de
 * agente: aparece como texto, nunca como HTML. Aprovar só registra a sua decisão; nada é executado (INV-001).
 */
function AgentProposalSummary({
  summary,
}: {
  summary: Extract<ApprovalCard['summary'], { kind: 'agent_proposal' }>;
}) {
  return (
    <div data-testid="agent-proposal" className="flex flex-col gap-2 text-sm">
      <p className="font-semibold break-words">{summary.title}</p>
      <p className="break-words">{summary.proposal}</p>
      <ul className="flex flex-col gap-1 text-dim">
        {summary.ownerNote.map((line, i) => (
          <li key={i} className="break-words">
            {line}
          </li>
        ))}
      </ul>
      {summary.evidence.length > 0 ? (
        <p className="text-xs text-dim break-words">Evidência: {summary.evidence.join(', ')}</p>
      ) : null}
      <p className="text-xs text-dim">
        Proposto por {summary.agentName} ({summary.agent}). Aprovar só registra a sua decisão: nada
        é executado.
      </p>
    </div>
  );
}
