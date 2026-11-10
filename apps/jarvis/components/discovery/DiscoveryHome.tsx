'use client';

import type { DiscoveryBatchView } from '@homefy/contracts';
import { useState } from 'react';
import { CANDIDATE_GROUPS, candidatesOf, isResearchDiscard, isSelectable } from '@/lib/discovery';
import { parseMoneyInput } from '@/lib/submit-form';
import { selectIsStale, useJarvisStore } from '@/lib/store';
import { PageHead } from '../ui/page-head';
import { EmptyState, ErrorState, Skeleton, StaleBanner } from '../ui/states';
import { BatchRequest } from './BatchRequest';
import { BatchSummary } from './BatchSummary';
import { CandidateRow } from './CandidateRow';
import { useLatestDiscovery, useSelectCandidates } from './queries';
import { ResearchDiscards } from './ResearchSummary';
import { SelectBar } from './SelectBar';

/**
 * A tela Descoberta (M5a, T-525): o lote semanal de produtos e, para cada candidato, o dossiê de por que parece um winner. Só
 * mostra, e leva UMA decisão do dono: quais candidatos seguem (a porta 1). Nada mais se decide aqui.
 */
export function DiscoveryHome() {
  const latest = useLatestDiscovery();
  const stale = useJarvisStore(selectIsStale);

  return (
    <div className="mx-auto flex w-full max-w-4xl flex-col gap-5 p-4">
      <PageHead
        eyebrow="Produtos novos"
        title="Descoberta"
        description="Todo domingo, 10 produtos que parecem winners, cada um com o dossiê do porquê."
      />
      {stale ? <StaleBanner /> : null}
      <BatchRequest />

      {latest.isPending ? (
        <div className="flex flex-col gap-3" data-testid="discovery-loading">
          <Skeleton className="h-20 w-full" />
          <Skeleton className="h-32 w-full" />
        </div>
      ) : latest.isError ? (
        <ErrorState error={latest.error} onRetry={() => void latest.refetch()} />
      ) : latest.data.view === null ? (
        <div data-testid="discovery-empty">
          <EmptyState title="Ainda não houve um lote">
            O primeiro sai no próximo domingo, ou peça agora.
          </EmptyState>
        </div>
      ) : (
        <Batch view={latest.data.view} />
      )}
    </div>
  );
}

function Batch({ view }: { view: DiscoveryBatchView }) {
  const { batch, candidates } = view;
  const stale = useJarvisStore(selectIsStale);
  const select = useSelectCandidates();
  /** Candidato marcado → o custo digitado (texto; vazio = não informei). Desmarcado não está no mapa. */
  const [marked, setMarked] = useState<Readonly<Record<string, string>>>({});

  // Só conta o que ainda pode ser escolhido: um lote relido pode ter mudado um candidato (já escolhido, fora da lista).
  const chosen = candidates.filter(
    (candidate) => isSelectable(candidate) && candidate.id in marked,
  );
  const costs = chosen.map((candidate) => parseMoneyInput(marked[candidate.id] ?? ''));

  const forget = () => {
    if (!select.isPending) select.reset();
  };

  const submit = () => {
    if (select.isPending || stale || chosen.length === 0) return;
    const items = chosen.map((candidate, index) => {
      const cost = costs[index];
      return {
        candidateId: candidate.id,
        unitCostCents: cost !== undefined && cost.ok ? cost.cents : null,
      };
    });
    select.mutate({ items }, { onSuccess: () => setMarked({}) });
  };

  return (
    <>
      <BatchSummary batch={batch} />
      {candidates.length === 0 ? (
        <p data-testid="discovery-no-candidates" className="text-sm text-dim">
          {batch.status === 'open'
            ? 'O lote está aberto. Os candidatos aparecem aqui conforme ficam prontos.'
            : 'Este lote não trouxe candidatos.'}
        </p>
      ) : (
        <>
          {CANDIDATE_GROUPS.map(({ status, heading }) => {
            const group = candidatesOf(candidates, status);
            if (group.length === 0) return null;
            return (
              <section
                key={status}
                aria-labelledby={`grupo-${status}`}
                data-testid={`group-${status}`}
                className="flex flex-col gap-3"
              >
                <h2 id={`grupo-${status}`} className="text-base font-medium">
                  {heading} <span className="num text-dim">({group.length})</span>
                </h2>
                <ul className="flex flex-col gap-3">
                  {group.map((candidate) => (
                    <CandidateRow
                      key={candidate.id}
                      candidate={candidate}
                      selection={{
                        cost: candidate.id in marked ? (marked[candidate.id] ?? '') : null,
                        disabled: select.isPending,
                        onToggle: (checked) => {
                          forget();
                          setMarked((now) => {
                            const next = { ...now };
                            if (checked) next[candidate.id] = '';
                            else delete next[candidate.id];
                            return next;
                          });
                        },
                        onCost: (text) => {
                          forget();
                          setMarked((now) => ({ ...now, [candidate.id]: text }));
                        },
                      }}
                    />
                  ))}
                </ul>
              </section>
            );
          })}
          <ResearchDiscards candidates={candidates.filter(isResearchDiscard)} />
          {candidates.some(isSelectable) || select.isSuccess || select.isError ? (
            <SelectBar
              count={chosen.length}
              hasInvalidCost={costs.some((cost) => !cost.ok)}
              hasMissingCost={costs.some((cost) => cost.ok && cost.cents === null)}
              pending={select.isPending}
              stale={stale}
              done={select.data}
              error={select.error}
              failed={select.isError}
              onSubmit={submit}
            />
          ) : null}
        </>
      )}
    </>
  );
}
