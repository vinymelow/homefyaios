'use client';

import { OverviewResponse } from '@homefy/contracts';
import { useQuery } from '@tanstack/react-query';
import { apiGet } from '@/lib/api';
import { LEVEL_LABEL, type Level } from '@/lib/killswitch';
import { selectIsStale, useJarvisStore } from '@/lib/store';
import { EventFeed } from './EventFeed';
import { HudCore } from './HudCore';
import { ErrorState, Skeleton } from '../ui/states';

/** O Núcleo (§13.1): "está tudo bem e precisa de mim?" em três segundos. No M0 mostra o que já existe. */
export function Nucleo() {
  const stale = useJarvisStore(selectIsStale);
  const overview = useQuery({
    queryKey: ['overview'],
    queryFn: () => apiGet('/api/overview', OverviewResponse),
  });
  const data = overview.data;
  const level = (data?.killswitch.level ?? 0) as Level;

  return (
    <div className="mx-auto flex w-full max-w-5xl flex-col gap-6 p-4">
      {stale ? (
        <p
          role="status"
          data-testid="stale-banner"
          className="rounded-(--radius-control) border border-border bg-surface-2 px-3 py-2 text-sm"
        >
          Os dados podem estar atrasados: a conexão em tempo real caiu. As decisões ficam
          desativadas até ela voltar.
        </p>
      ) : null}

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
          <p className="rounded-(--radius-card) border border-border bg-surface p-4 text-dim">
            Vendas, gasto de anúncios, cartões abertos e o pipeline aparecem aqui conforme cada
            marco entrega os seus dados.
          </p>
        </div>
      </section>

      <EventFeed />
    </div>
  );
}
