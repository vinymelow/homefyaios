'use client';

import type { DiscoveryCandidate, DiscoveryResearch } from '@homefy/contracts';
import { ChevronDown } from 'lucide-react';
import { useId, useState } from 'react';
import { cn } from '@/lib/cn';
import {
  CANDIDATE_STATUS_LABEL,
  RESEARCH_DECISION_LABEL,
  RESEARCH_DISCARDED_LABEL,
  researchReasonLine,
} from '@/lib/discovery';
import { pillClass, type Tone } from '../ui/badges';

const DECISION_TONE: Record<DiscoveryResearch['decision'], Tone> = {
  PROCEED: 'ok',
  INVESTIGATE: 'warn',
  STOP: 'neutral',
};

/**
 * O que o Research (A11; M14; ADR-057) concluiu sobre um candidato: a nota e a decisão (contas do código), o problema em uma frase e a hipótese
 * de lacuna 1; as outras abrem sob demanda. Tudo o que o agente escreveu é dado (INV-004): só texto, nunca link nem HTML.
 */
export function ResearchSummary({ research }: { research: DiscoveryResearch }) {
  const [open, setOpen] = useState(false);
  const moreId = useId();
  const [first, ...others] = research.gapHypotheses;

  return (
    <div
      data-testid="candidate-research"
      data-decision={research.decision}
      className="flex flex-col gap-2 rounded-(--radius-control) border border-border bg-surface-2 p-3"
    >
      <div className="flex flex-wrap items-center gap-1.5">
        <span className="text-xs font-semibold text-dim">Research</span>
        {research.score === null ? null : (
          <span data-testid="research-score" className={cn(pillClass('info'), 'num')}>
            Nota {research.score}
          </span>
        )}
        <span
          data-testid="research-decision"
          className={pillClass(DECISION_TONE[research.decision])}
        >
          {RESEARCH_DECISION_LABEL[research.decision]}
        </span>
      </div>
      {research.problem ? (
        <p data-testid="research-problem" className="text-sm break-words">
          {research.problem}
        </p>
      ) : null}
      {research.knockouts.length > 0 ? (
        <ul data-testid="research-knockouts" className="flex flex-col gap-1 text-sm">
          {research.knockouts.map((line, index) => (
            <li key={index} className="break-words">
              {line}
            </li>
          ))}
        </ul>
      ) : null}
      {first ? (
        <p data-testid="research-gap-1" className="text-sm break-words">
          <span className="font-semibold">Lacuna 1:</span> {first.person}, {first.moment}.{' '}
          <span className="text-dim">{first.evidence}</span>
        </p>
      ) : null}
      {others.length > 0 || research.openQuestions.length > 0 ? (
        <>
          <button
            type="button"
            aria-expanded={open}
            aria-controls={moreId}
            data-testid="research-more-toggle"
            onClick={() => setOpen((now) => !now)}
            className="inline-flex min-h-9 w-fit items-center gap-1.5 rounded-(--radius-control) text-sm font-semibold text-accent pointer-coarse:min-h-11"
          >
            <ChevronDown
              aria-hidden
              className={cn('size-4 transition-transform', open && 'rotate-180')}
            />
            {open ? 'Ver menos' : 'Ver mais do Research'}
          </button>
          <div
            id={moreId}
            hidden={!open}
            data-testid="research-more"
            className="flex flex-col gap-2"
          >
            {others.map((gap, index) => (
              <p key={index} className="text-sm break-words">
                <span className="font-semibold">Lacuna {index + 2}:</span> {gap.person},{' '}
                {gap.moment}. <span className="text-dim">{gap.evidence}</span>
              </p>
            ))}
            {research.openQuestions.length > 0 ? (
              <div className="flex flex-col gap-1">
                <p className="text-xs font-semibold text-dim">Falta resolver</p>
                <ul className="flex list-disc flex-col gap-1 pl-5 text-sm">
                  {research.openQuestions.map((question, index) => (
                    <li key={index} className="break-words">
                      {question}
                    </li>
                  ))}
                </ul>
              </div>
            ) : null}
          </div>
        </>
      ) : null}
    </div>
  );
}

/**
 * "Descartados pelo Research (n)": fechada por padrão, uma linha por candidato com o motivo. O título é texto de fora (INV-004): só texto.
 * A lista fica no documento mesmo fechada (`hidden`), para o leitor de tela e os testes a encontrarem ao abrir.
 */
export function ResearchDiscards({ candidates }: { candidates: readonly DiscoveryCandidate[] }) {
  const [open, setOpen] = useState(false);
  const listId = useId();
  if (candidates.length === 0) return null;

  return (
    <section data-testid="research-discards" className="flex flex-col gap-2">
      <button
        type="button"
        aria-expanded={open}
        aria-controls={listId}
        data-testid="research-discards-toggle"
        onClick={() => setOpen((now) => !now)}
        className="inline-flex min-h-9 w-fit items-center gap-1.5 rounded-(--radius-control) text-base font-medium pointer-coarse:min-h-11"
      >
        <ChevronDown
          aria-hidden
          className={cn('size-4 transition-transform', open && 'rotate-180')}
        />
        {RESEARCH_DISCARDED_LABEL} <span className="num text-dim">({candidates.length})</span>
      </button>
      <ul id={listId} hidden={!open} className="flex flex-col gap-2">
        {candidates.map((candidate) => (
          <li
            key={candidate.id}
            data-testid={`candidate-${candidate.id}`}
            data-status={candidate.status}
            className="flex flex-col gap-1 rounded-(--radius-card) border border-border bg-surface p-3"
          >
            <div className="flex flex-wrap items-start justify-between gap-2">
              <span className="min-w-0 flex-1 basis-48 text-sm font-semibold break-words">
                {candidate.title}
              </span>
              <span data-testid="candidate-status" className={pillClass('neutral')}>
                {candidate.research
                  ? RESEARCH_DECISION_LABEL[candidate.research.decision]
                  : CANDIDATE_STATUS_LABEL[candidate.status]}
              </span>
            </div>
            <p data-testid="candidate-reason" className="text-sm break-words text-dim">
              {researchReasonLine(candidate)}
            </p>
          </li>
        ))}
      </ul>
    </section>
  );
}
