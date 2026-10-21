'use client';

import type { DiscoveryCandidate, DiscoveryCandidateStatus } from '@homefy/contracts';
import { ChevronDown } from 'lucide-react';
import { useId, useState } from 'react';
import { cn } from '@/lib/cn';
import { CANDIDATE_STATUS_LABEL, CONFIDENCE_LABEL, daysRunningLabel } from '@/lib/discovery';
import { pillClass, type Tone } from '../ui/badges';
import { Dossier } from './Dossier';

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

/**
 * Um candidato: o essencial na linha (título, estado, nota, a razão em uma frase, a confiança e há quantos dias o anúncio roda) e o
 * dossiê atrás de um botão que abre e fecha (teclado: Enter e Espaço). Nada aqui decide: a aprovação é de outro cartão.
 */
export function CandidateRow({ candidate }: { candidate: DiscoveryCandidate }) {
  const [open, setOpen] = useState(false);
  const panelId = useId();
  const { evidence } = candidate;
  const days = evidence.ad.daysRunning;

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
