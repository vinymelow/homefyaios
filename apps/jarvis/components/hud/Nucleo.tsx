'use client';

import { OverviewResponse } from '@homefy/contracts';
import { useQuery } from '@tanstack/react-query';
import Link from 'next/link';
import { apiGet } from '@/lib/api';
import { age } from '@/lib/countdown';
import { LEVEL_LABEL, type Level } from '@/lib/killswitch';
import { selectIsStale, useJarvisStore } from '@/lib/store';
import { useNow } from '@/lib/use-now';
import { useVoice } from '@/lib/voice/provider';
import { voiceRing } from '@/lib/voice/status';
import { ChannelHealth } from './ChannelHealth';
import { EventFeed } from './EventFeed';
import { HudRing } from './HudRing';
import { Countdown } from '../decisions/Countdown';
import { usePipelineSummary } from '../pipeline/queries';
import { buttonVariants } from '../ui/button';
import { PageHead } from '../ui/page-head';
import { ErrorState, Skeleton, StaleBanner } from '../ui/states';

/** O Núcleo (§13.1): "está tudo bem e precisa de mim?" em três segundos. No M0 mostra o que já existe. */
export function Nucleo() {
  const stale = useJarvisStore(selectIsStale);
  const overview = useQuery({
    queryKey: ['overview'],
    queryFn: () => apiGet('/api/overview', OverviewResponse),
  });
  const catalog = usePipelineSummary().data;
  const now = useNow();
  const voice = useVoice();
  const data = overview.data;
  const level = (data?.killswitch.level ?? 0) as Level;
  const cards = data?.approvals;
  // O alerta do kill switch vale mais que tudo; depois vem a conversa por voz; senão, repouso.
  const ring = level > 0 ? null : voiceRing(voice.phase, voice.status, voice.talking);

  return (
    <div className="mx-auto flex w-full max-w-5xl flex-col gap-6 px-4 pt-5 sm:px-6 sm:pt-7">
      <PageHead
        eyebrow="Visão geral"
        title="Núcleo"
        description="Está tudo bem e precisa de você? A resposta em três segundos."
      />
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
          <HudRing
            state={level > 0 ? 'alert' : (ring?.state ?? 'idle')}
            level={level}
            center={ring?.center}
          />
        )}

        <div className="flex flex-col gap-3 text-sm">
          <dl className="grid grid-cols-2 gap-3" data-testid="nucleo-blocks">
            <div className="rounded-(--radius-card) border border-border bg-surface shadow-card p-4">
              <dt className="text-dim">Kill switch</dt>
              <dd className="mt-1 text-lg font-semibold" data-testid="nucleo-killswitch">
                {data ? LEVEL_LABEL[level] : '—'}
              </dd>
            </div>
            <div className="rounded-(--radius-card) border border-border bg-surface shadow-card p-4">
              <dt className="text-dim">Eventos nas últimas 24 h</dt>
              <dd className="num mt-1 text-lg font-semibold" data-testid="nucleo-events24h">
                {data ? data.ledger.eventsLast24h : '—'}
              </dd>
            </div>
          </dl>
          <dl className="grid gap-3">
            <div className="rounded-(--radius-card) border border-border bg-surface shadow-card p-4">
              <dt className="text-dim">Decisões esperando você</dt>
              <dd className="mt-1" data-testid="nucleo-approvals">
                <span className="block text-lg font-semibold">
                  {cards ? (
                    <Link href="/decisions" className="block hover:underline pointer-coarse:py-2">
                      {cards.open === 0 ? (
                        'Nenhuma'
                      ) : (
                        <>
                          <span className="num">{cards.open}</span>{' '}
                          {cards.open === 1 ? 'cartão aberto' : 'cartões abertos'}
                        </>
                      )}
                    </Link>
                  ) : (
                    '—'
                  )}
                </span>
                {cards && cards.open > 0 && cards.oldestRequestedAt && cards.nextExpiresAt ? (
                  <span className="mt-1 flex flex-wrap items-center gap-x-3 text-xs text-dim">
                    <span data-testid="nucleo-approvals-oldest">
                      o mais antigo {age(cards.oldestRequestedAt, now)}
                    </span>
                    <Countdown expiresAt={cards.nextExpiresAt} />
                  </span>
                ) : null}
              </dd>
            </div>
            <div className="rounded-(--radius-card) border border-border bg-surface shadow-card p-4">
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
          {data ? <ChannelHealth channels={data.channels} now={now} /> : null}
          <Link
            href="/submit"
            data-testid="nucleo-new-product"
            className={buttonVariants({ variant: 'primary', className: 'w-fit' })}
          >
            Novo produto
          </Link>
          <p className="rounded-(--radius-card) border border-border bg-surface shadow-card p-4 text-dim">
            Vendas e gasto de anúncios aparecem aqui conforme cada marco entrega os seus dados.
          </p>
        </div>
      </section>

      <EventFeed />
    </div>
  );
}
