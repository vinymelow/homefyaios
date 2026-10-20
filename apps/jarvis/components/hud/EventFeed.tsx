'use client';

import { LedgerPage } from '@homefy/contracts';
import { useQuery } from '@tanstack/react-query';
import { AlertOctagon, Info, TriangleAlert } from 'lucide-react';
import { apiGet } from '@/lib/api';
import { actorLabel, describeEvent, type Tone } from '@/lib/describe-event';
import { formatTime } from '@/lib/format';
import { EmptyState, ErrorState, Skeleton } from '../ui/states';

const TONE: Record<Tone, { icon: typeof Info; label: string; className: string }> = {
  neutral: { icon: Info, label: '', className: 'text-dim' },
  warn: { icon: TriangleAlert, label: 'Atenção: ', className: 'text-working' },
  alert: { icon: AlertOctagon, label: 'Alerta: ', className: 'text-attention' },
};

/**
 * Rodapé do Núcleo: os últimos 20 eventos do Ledger em linguagem natural (§13.1). Os dados vêm da API; o SSE só
 * invalida a consulta `['ledger']`, e é daí que um evento novo aparece (§11.3).
 */
export function EventFeed() {
  const query = useQuery({
    queryKey: ['ledger', { limit: 20 }],
    queryFn: () => apiGet('/api/ledger?limit=20', LedgerPage),
  });

  return (
    <section
      aria-labelledby="feed-title"
      className="rounded-(--radius-card) border border-border bg-surface shadow-card p-4"
    >
      <h2 id="feed-title" className="mb-3 text-sm font-medium text-dim">
        Últimos eventos do Ledger
      </h2>
      {query.isPending ? (
        <div className="space-y-2" aria-busy>
          <Skeleton className="h-5" />
          <Skeleton className="h-5" />
          <Skeleton className="h-5" />
        </div>
      ) : query.isError ? (
        <ErrorState error={query.error} onRetry={() => void query.refetch()} />
      ) : query.data.items.length === 0 ? (
        <EmptyState title="Nenhum evento ainda">
          Quando algo acontecer no sistema, aparece aqui na hora.
        </EmptyState>
      ) : (
        <ol
          aria-live="polite"
          aria-relevant="additions"
          data-testid="event-feed"
          className="space-y-1.5"
        >
          {query.data.items.map((event) => {
            const { text, tone } = describeEvent(event);
            const { icon: Icon, label, className } = TONE[tone];
            return (
              <li
                key={event.seq}
                data-testid="event-item"
                data-type={event.type}
                className="flex items-start gap-3 text-sm"
              >
                <time dateTime={event.ts} className="num w-16 shrink-0 pt-0.5 text-xs text-dim">
                  {formatTime(event.ts)}
                </time>
                <Icon aria-hidden className={`mt-0.5 size-4 shrink-0 ${className}`} />
                <span>
                  <span className="sr-only">{label}</span>
                  <span className="text-dim">{actorLabel(event.actor)} · </span>
                  {text}
                </span>
              </li>
            );
          })}
        </ol>
      )}
    </section>
  );
}
