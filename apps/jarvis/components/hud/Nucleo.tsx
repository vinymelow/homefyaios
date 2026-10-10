'use client';

import { OverviewResponse } from '@homefy/contracts';
import { useQuery } from '@tanstack/react-query';
import Link from 'next/link';
import { apiGet } from '@/lib/api';
import { LEVEL_LABEL, type Level } from '@/lib/killswitch';
import { selectIsStale, useJarvisStore } from '@/lib/store';
import { EventFeed } from './EventFeed';
import { HudCore } from './HudCore';
import { usePipelineSummary } from '../pipeline/queries';
import { ErrorState, Skeleton, StaleBanner } from '../ui/states';

/** O Núcleo (§13.1): "está tudo bem e precisa de mim?" em três segundos. No M0 mostra o que já existe. */
export function Nucleo() {
  const stale = useJarvisStore(selectIsStale);
  const overview = useQuery({
    queryKey: ['overview'],
    queryFn: () => apiGet('/api/overview', OverviewResponse),
  });
  const catalog = usePipelineSummary().data;
  const data = overview.data;
  const level = (data?.killswitch.level ?? 0) as Level;

  return (
    <div className="mx-auto flex w-full max-w-5xl flex-col gap-6 p-4">
      {stale ? <StaleBanner /> : null}

      <section
        aria-label="Estado do sistema"
        className="grid items-center gap-6 md:grid-cols-[1fr_1fr]"
      >
        {overview.isPending ? (
          <Skeleton className="mx-auto aspect-square w-full max-w-64 rounded-full" />
        ) : overview.isError ? (
          <ErrorState error={overview.error} onRetry={() => void overview.refetch()} />
        ) : (
          <HudCore state={level > 0 ? 'alert' : 'idle'} level={level} />
        )}

        <div className="flex flex-col gap-3 text-sm">
          <dl className="grid grid-cols-2 gap-3" data-testid="nucleo-blocks">
            <div className="rounded-(--radius-card) border border-border bg-surface p-4">
              <dt className="text-dim">Kill switch</dt>
              <dd className="mt-1 text-lg font-semibold" data-testid="nucleo-killswitch">
                {data ? LEVEL_LABEL[level] : '—'}
              </dd>
            </div>
            <div className="rounded-(--radius-card) border border-border bg-surface p-4">
              <dt className="text-dim">Eventos nas últimas 24 h</dt>
              <dd className="num mt-1 text-lg font-semibold" data-testid="nucleo-events24h">
                {data ? data.ledger.eventsLast24h : '—'}
              </dd>
            </div>
          </dl>
          <dl className="grid gap-3">
            <div className="rounded-(--radius-card) border border-border bg-surface p-4">
              <dt className="text-dim">Catálogo (Pipeline)</dt>
              <dd className="mt-1 text-lg font-semibold" data-testid="nucleo-catalog">
                {catalog ? (
                  <Link href="/pipeline" className="block hover:underline pointer-coarse:py-2">
                    <span className="num">{catalog.total}</span>{' '}
                    {catalog.total === 1 ? 'produto' : 'produtos'} ·{' '}
                    <span className="num">{catalog.pending.noHtml}</span> sem HTML
                  </Link>
                ) : (
                  '—'
                )}
              </dd>
            </div>
          </dl>
          <p className="rounded-(--radius-card) border border-border bg-surface p-4 text-dim">
            Vendas, gasto de anúncios e cartões abertos aparecem aqui conforme cada marco entrega os
            seus dados.
          </p>
        </div>
      </section>

      <EventFeed />
    </div>
  );
}
