'use client';

import type { DiscoveryCandidate, DiscoveryCandidateStatus } from '@homefy/contracts';
import { ChevronDown } from 'lucide-react';
import Link from 'next/link';
import { useId, useState } from 'react';
import { cn } from '@/lib/cn';
import {
  CANDIDATE_STATUS_LABEL,
  CONFIDENCE_LABEL,
  SELECT_COST_INVALID,
  daysRunningLabel,
  isSelectable,
} from '@/lib/discovery';
import { parseMoneyInput } from '@/lib/submit-form';
import { pillClass, type Tone } from '../ui/badges';
import { ReportFailure } from '../learning/ReportFailure';
import { Dossier } from './Dossier';
import { ResearchSummary } from './ResearchSummary';

const STATUS_TONE: Record<DiscoveryCandidateStatus, Tone> = {
  recommended: 'ok',
  needs_data: 'warn',
  dismissed: 'neutral',
};

const CONFIDENCE_TONE: Record<DiscoveryCandidate['evidence']['confidence'], Tone> = {
  low: 'warn',
  medium: 'neutral',
  high: 'ok',
};

/** A escolha do dono nesta linha: `cost` é o texto digitado (`null` = desmarcado). Quem guarda o estado é a lista. */
export interface RowSelection {
  cost: string | null;
  disabled: boolean;
  onToggle: (checked: boolean) => void;
  onCost: (text: string) => void;
}

/**
 * Um candidato: o essencial na linha (título, estado, nota, a razão em uma frase, a confiança e há quantos dias o anúncio roda) e o
 * dossiê atrás de um botão que abre e fecha (teclado: Enter e Espaço). Nada aqui decide: a aprovação é de outro cartão.
 */
export function CandidateRow({
  candidate,
  selection,
}: {
  candidate: DiscoveryCandidate;
  selection?: RowSelection;
}) {
  const [open, setOpen] = useState(false);
  const panelId = useId();
  const { evidence } = candidate;
  const days = evidence.ad.daysRunning;
  const checkId = useId();
  const costId = useId();
  const costErrorId = useId();
  const costInvalid =
    selection?.cost !== undefined && selection.cost !== null && !parseMoneyInput(selection.cost).ok;

  return (
    <li
      data-testid={`candidate-${candidate.id}`}
      data-status={candidate.status}
      className="rounded-(--radius-card) border border-border bg-surface shadow-card"
    >
      <div className="flex flex-col gap-2 p-4">
        <div className="flex flex-wrap items-start justify-between gap-2">
          <h3 className="min-w-0 flex-1 basis-60 text-base font-semibold break-words">
            {candidate.title}
          </h3>
          <div className="flex flex-wrap items-center gap-1.5">
            <span
              data-testid="candidate-status"
              className={pillClass(STATUS_TONE[candidate.status])}
            >
              {CANDIDATE_STATUS_LABEL[candidate.status]}
            </span>
            {candidate.score === null ? null : (
              <span data-testid="candidate-score" className={cn(pillClass('info'), 'num')}>
                Nota {candidate.score}
              </span>
            )}
          </div>
        </div>
        <p data-testid="candidate-reason" className="text-sm break-words">
          {candidate.reason}
        </p>
        {candidate.research ? <ResearchSummary research={candidate.research} /> : null}
        {candidate.briefArtifactId ? (
          <ReportFailure
            kind="artifact"
            id={candidate.briefArtifactId}
            label="A análise do candidato"
            testId={`candidate-${candidate.id}`}
          />
        ) : null}
        <div className="flex flex-wrap items-center gap-1.5">
          <span
            data-testid="candidate-confidence"
            className={pillClass(CONFIDENCE_TONE[evidence.confidence])}
          >
            Confiança {CONFIDENCE_LABEL[evidence.confidence]}
          </span>
          {days === null ? null : (
            <span data-testid="candidate-days" className="num text-xs text-dim">
              Roda há {daysRunningLabel(days)}
            </span>
          )}
        </div>
        {candidate.productId !== null ? (
          <p data-testid="candidate-in-progress" className="text-sm">
            <span className={pillClass('ok')}>Em andamento</span>{' '}
            <Link
              href={`/pipeline/${candidate.productId}`}
              data-testid="candidate-pipeline-link"
              className="inline-flex min-h-9 items-center font-semibold text-accent underline underline-offset-2 pointer-coarse:min-h-11"
            >
              Ver no Pipeline
            </Link>
          </p>
        ) : selection !== undefined && isSelectable(candidate) ? (
          <div className="flex flex-col gap-2">
            <label
              htmlFor={checkId}
              className="inline-flex min-h-9 w-fit items-center gap-2 text-sm font-semibold pointer-coarse:min-h-11"
            >
              <input
                id={checkId}
                type="checkbox"
                data-testid="candidate-select"
                checked={selection.cost !== null}
                disabled={selection.disabled}
                onChange={(event) => selection.onToggle(event.target.checked)}
                className="size-5 accent-(--accent)"
              />
              <span className="min-w-0 break-words">Seguir com {candidate.title}</span>
            </label>
            {selection.cost === null ? null : (
              <div className="flex flex-col gap-1">
                <label htmlFor={costId} className="text-sm text-dim">
                  Custo por unidade (US$)
                </label>
                <input
                  id={costId}
                  type="text"
                  inputMode="decimal"
                  autoComplete="off"
                  data-testid="candidate-cost"
                  value={selection.cost}
                  disabled={selection.disabled}
                  placeholder="opcional, ex.: 6,10"
                  aria-invalid={costInvalid}
                  aria-describedby={costInvalid ? costErrorId : undefined}
                  onChange={(event) => selection.onCost(event.target.value)}
                  className="h-10 w-full max-w-56 rounded-(--radius-control) border border-border bg-bg px-3 text-sm"
                />
                {costInvalid ? (
                  <p
                    id={costErrorId}
                    data-testid="candidate-cost-error"
                    className="text-sm text-attention"
                  >
                    {SELECT_COST_INVALID}
                  </p>
                ) : null}
              </div>
            )}
          </div>
        ) : null}
        <button
          type="button"
          aria-expanded={open}
          aria-controls={panelId}
          data-testid="dossier-toggle"
          onClick={() => setOpen((now) => !now)}
          className="inline-flex min-h-9 w-fit items-center gap-1.5 rounded-(--radius-control) text-sm font-semibold text-accent pointer-coarse:min-h-11"
        >
          <ChevronDown
            aria-hidden
            className={cn('size-4 transition-transform', open && 'rotate-180')}
          />
          {open ? 'Fechar o dossiê' : 'Ver o dossiê'}
        </button>
      </div>
      <div id={panelId} hidden={!open}>
        {open ? <Dossier evidence={evidence} sourceUrls={candidate.sourceUrls} /> : null}
      </div>
    </li>
  );
}
