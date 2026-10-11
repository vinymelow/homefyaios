'use client';

import type { ApprovalCard } from '@homefy/contracts';
import Link from 'next/link';
import { useState } from 'react';
import { actionLabel, formatRisk, isOpen, PROPOSAL_STATUS_LABEL } from '@/lib/decisions';
import { formatDateTime } from '@/lib/format';
import { selectIsStale, useJarvisStore } from '@/lib/store';
import { RiskBadge } from '../ui/badges';
import { Button } from '../ui/button';
import { EmptyState, ErrorState, Skeleton, StaleBanner } from '../ui/states';
import { Tabs } from '../ui/tabs';
import { Countdown } from './Countdown';
import { useApprovalList, type ApprovalFilter } from './queries';

const TABS = [
  { key: 'open', label: 'Abertas' },
  { key: 'decided', label: 'Decididas' },
] as const satisfies readonly { key: ApprovalFilter; label: string }[];

/**
 * A tela Decisões (§13.3): a lista de cartões ordenada pelo prazo (o que vence primeiro aparece primeiro), com a contagem
 * regressiva e o valor em risco. A resposta se dá no cartão (`/decisions/[code]`); aqui só se escolhe qual abrir. Cartões novos
 * são anunciados por `aria-live="polite"`.
 */
export function DecisionList() {
  const [filter, setFilter] = useState<ApprovalFilter>('open');
  const stale = useJarvisStore(selectIsStale);

  return (
    <div className="mx-auto flex w-full max-w-3xl flex-col gap-5 p-4">
      <header className="flex flex-col gap-1">
        <h1 className="text-xl font-semibold">Decisões</h1>
        <p className="text-sm text-dim">
          O que o sistema pediu a você. Sem resposta no prazo, o cartão vence e nada acontece.
        </p>
      </header>
      {stale ? <StaleBanner /> : null}
      <Tabs label="Filtro das decisões" tabs={TABS} active={filter} onChange={setFilter}>
        <Cards filter={filter} />
      </Tabs>
    </div>
  );
}

function Cards({ filter }: { filter: ApprovalFilter }) {
  const list = useApprovalList(filter);

  if (list.isPending) {
    return (
      <div className="flex flex-col gap-3" data-testid="decisions-loading" aria-busy>
        <Skeleton className="h-20 w-full" />
        <Skeleton className="h-20 w-full" />
      </div>
    );
  }
  if (list.isError) return <ErrorState error={list.error} onRetry={() => void list.refetch()} />;
  if (list.cards.length === 0) {
    return filter === 'open' ? (
      <EmptyState title="Nenhuma decisão esperando você">
        Quando o sistema precisar da sua resposta, o cartão aparece aqui na hora.
      </EmptyState>
    ) : (
      <EmptyState title="Nada decidido ainda">
        Os cartões que você responder (ou que vencerem) ficam aqui como histórico.
      </EmptyState>
    );
  }
  return (
    <>
      <ul
        aria-live="polite"
        aria-relevant="additions"
        data-testid="decision-list"
        className="flex flex-col gap-3"
      >
        {list.cards.map((card) => (
          <Row key={card.approvalId} card={card} />
        ))}
      </ul>
      {list.hasNextPage ? (
        <div className="mt-4 flex justify-center">
          <Button
            size="sm"
            disabled={list.isFetchingNextPage}
            onClick={() => void list.fetchNextPage()}
          >
            {list.isFetchingNextPage ? 'Carregando…' : 'Carregar mais'}
          </Button>
        </div>
      ) : null}
    </>
  );
}

function Row({ card }: { card: ApprovalCard }) {
  const open = isOpen(card);
  return (
    <li
      data-testid="decision-row"
      data-code={card.shortCode}
      data-status={card.status}
      className="rounded-(--radius-card) border border-border bg-surface"
    >
      <Link
        href={`/decisions/${card.shortCode}`}
        className="flex flex-col gap-1.5 rounded-(--radius-card) p-3 hover:bg-surface-2 pointer-coarse:min-h-11"
      >
        <span className="flex flex-wrap items-baseline gap-x-2">
          <span className="num text-sm text-dim">#{card.shortCode}</span>
          <span className="font-medium">{actionLabel(card.actionType)}</span>
        </span>
        <span className="text-sm text-dim">{card.product?.title ?? 'Sem produto'}</span>
        <span className="flex flex-wrap items-center gap-x-3 gap-y-1 text-xs">
          <RiskBadge risk={card.risk} />
          <span className="num text-dim">em risco {formatRisk(card)}</span>
          {open ? (
            <Countdown expiresAt={card.expiresAt} />
          ) : (
            <span className="text-dim">
              {PROPOSAL_STATUS_LABEL[card.status]}
              {card.decidedAt ? ` · ${formatDateTime(card.decidedAt)}` : ''}
            </span>
          )}
        </span>
      </Link>
    </li>
  );
}
