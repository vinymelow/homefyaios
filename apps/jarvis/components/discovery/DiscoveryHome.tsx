'use client';

import type { DiscoveryBatchView } from '@homefy/contracts';
import { CANDIDATE_GROUPS, candidatesOf } from '@/lib/discovery';
import { selectIsStale, useJarvisStore } from '@/lib/store';
import { PageHead } from '../ui/page-head';
import { EmptyState, ErrorState, Skeleton, StaleBanner } from '../ui/states';
import { BatchRequest } from './BatchRequest';
import { BatchSummary } from './BatchSummary';
import { CandidateRow } from './CandidateRow';
import { useLatestDiscovery } from './queries';

/**
 * A tela Descoberta (M5a, T-525): o lote semanal de produtos e, para cada candidato, o dossiê de por que parece um winner. Só
 * mostra: nenhum botão aqui aprova ou rejeita (a escolha dos candidatos é um cartão, em Decisões).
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
        CANDIDATE_GROUPS.map(({ status, heading }) => {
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
                  <CandidateRow key={candidate.id} candidate={candidate} />
                ))}
              </ul>
            </section>
          );
        })
      )}
    </>
  );
}
