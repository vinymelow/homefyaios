'use client';

import { LedgerPage, OverviewResponse } from '@homefy/contracts';
import { useQuery } from '@tanstack/react-query';
import { AlertOctagon, ListChecks, WifiOff } from 'lucide-react';
import Link from 'next/link';
import { apiGet } from '@/lib/api';
import { cn } from '@/lib/cn';
import { jarvisRing } from '@/lib/jarvis-ring';
import { LEVEL_LABEL, type Level } from '@/lib/killswitch';
import { selectIsStale, useJarvisStore } from '@/lib/store';
import { useVoice } from '@/lib/voice/provider';
import { EventFeed } from '../hud/EventFeed';
import { HudRing } from '../hud/HudRing';
import { PageHead } from '../ui/page-head';
import { ErrorState, Skeleton, StaleBanner } from '../ui/states';
import { VoicePanel } from '../voice/VoicePanel';

/** Tarefas de agente em andamento, pelo feed: começaram e ainda não terminaram (o mesmo assunto). */
export function workingFrom(items: readonly { type: string; subject: { id: string } }[]): number {
  const finished = new Set(
    items.filter((e) => e.type === 'agent.task.finished').map((e) => e.subject.id),
  );
  return items.filter((e) => e.type === 'agent.task.started' && !finished.has(e.subject.id)).length;
}

/**
 * A home Jarvis (M12; ADR-054 ponto 1; §13.1): o anel com sete estados (em espera, ouvindo, pensando, falando, cartão pendente, executando,
 * parado), a transcrição da conversa, o que os agentes estão fazendo ao vivo (o feed do Ledger, pelo SSE) e SÓ as exceções: o kill switch,
 * a conexão caída, os cartões que esperam. Nenhum número de operação mora aqui: isso é o System Control. A voz é a de sempre (`VoicePanel`).
 */
export function JarvisHome() {
  const stale = useJarvisStore(selectIsStale);
  const overview = useQuery({
    queryKey: ['overview'],
    queryFn: () => apiGet('/api/overview', OverviewResponse),
  });
  const feed = useQuery({
    queryKey: ['ledger', { limit: 20 }],
    queryFn: () => apiGet('/api/ledger?limit=20', LedgerPage),
  });
  const voice = useVoice();
  const data = overview.data;
  const level = (data?.killswitch.level ?? 0) as Level;
  const open = data?.approvals.open ?? 0;
  const ring = jarvisRing({
    level,
    voice: { phase: voice.phase, status: voice.status, talking: voice.talking },
    openCards: open,
    working: workingFrom(feed.data?.items ?? []),
  });
  const transcripts = voice.transcripts.slice(-8);

  return (
    <div className="mx-auto flex w-full max-w-5xl flex-col gap-6 px-4 pt-5 sm:px-6 sm:pt-7">
      <PageHead
        eyebrow="Voz e estado"
        title="Jarvis"
        description="Fale com o Jarvis. Aqui só aparece o que precisa de você; os números ficam no System Control."
      />
      {stale ? <StaleBanner /> : null}

      <section
        aria-label="Estado do Jarvis"
        data-testid="jarvis-ring"
        data-jarvis-state={ring.state}
        className="grid items-center gap-6 md:grid-cols-[1fr_1fr]"
      >
        {overview.isPending ? (
          <Skeleton className="mx-auto aspect-square w-full max-w-64 rounded-full" />
        ) : overview.isError ? (
          <ErrorState error={overview.error} onRetry={() => void overview.refetch()} />
        ) : (
          <HudRing state={ring.hud} level={level} center={ring.center} />
        )}

        <div className="flex flex-col gap-3 text-sm">
          <Exceptions level={level} open={open} stale={stale} loaded={data !== undefined} />
          <section
            aria-labelledby="transcricao"
            className="rounded-(--radius-card) border border-border bg-surface shadow-card p-4"
          >
            <h2 id="transcricao" className="mb-2 text-sm font-medium text-dim">
              Conversa
            </h2>
            <ol
              aria-live="polite"
              data-testid="jarvis-transcript"
              className="flex max-h-48 flex-col gap-1 overflow-y-auto"
            >
              {transcripts.length === 0 ? (
                <li className="text-dim">Nada dito ainda. A última fala aparece aqui.</li>
              ) : (
                transcripts.map((line) => (
                  <li key={line.ordinal} data-speaker={line.speaker}>
                    <span className="font-medium">
                      {line.speaker === 'user' ? 'Você' : 'Jarvis'}:{' '}
                    </span>
                    <span className={cn(!line.final && 'text-dim')}>{line.text}</span>
                  </li>
                ))
              )}
            </ol>
            {data ? <VoicePanel channel={data.channels.voice} /> : null}
          </section>
        </div>
      </section>

      <section aria-labelledby="ao-vivo" className="flex flex-col gap-2">
        <h2 id="ao-vivo" className="text-base font-medium">
          O que os agentes estão fazendo
        </h2>
        <EventFeed />
      </section>
    </div>
  );
}

/** Só o que é exceção: nada aqui quando está tudo bem (e então a tela diz isso, em uma linha). */
function Exceptions({
  level,
  open,
  stale,
  loaded,
}: {
  level: Level;
  open: number;
  stale: boolean;
  loaded: boolean;
}) {
  const items: {
    key: string;
    icon: typeof AlertOctagon;
    text: string;
    href?: string;
    tone: string;
  }[] = [];
  if (level > 0) {
    items.push({
      key: 'killswitch',
      icon: AlertOctagon,
      text: `Kill switch no nível ${level}: ${LEVEL_LABEL[level]}.`,
      tone: 'text-attention',
    });
  }
  if (stale) {
    items.push({
      key: 'stale',
      icon: WifiOff,
      text: 'Conexão em tempo real caída: os dados podem estar atrasados.',
      tone: 'text-working',
    });
  }
  if (open > 0) {
    items.push({
      key: 'cards',
      icon: ListChecks,
      text: open === 1 ? '1 cartão espera você.' : `${open} cartões esperam você.`,
      href: '/system-control',
      tone: 'text-accent',
    });
  }
  return (
    <section
      aria-labelledby="excecoes"
      data-testid="jarvis-exceptions"
      className="rounded-(--radius-card) border border-border bg-surface shadow-card p-4"
    >
      <h2 id="excecoes" className="mb-2 text-sm font-medium text-dim">
        Precisa de você
      </h2>
      {!loaded ? (
        <Skeleton className="h-5" />
      ) : items.length === 0 ? (
        <p data-testid="jarvis-all-clear">Nada agora. Está tudo rodando.</p>
      ) : (
        <ul className="flex flex-col gap-1.5">
          {items.map(({ key, icon: Icon, text, href, tone }) => (
            <li
              key={key}
              data-testid={`jarvis-exception-${key}`}
              className="flex items-start gap-2"
            >
              <Icon aria-hidden className={cn('mt-0.5 size-4 shrink-0', tone)} />
              {href ? (
                <Link
                  href={href}
                  className="underline-offset-2 hover:underline pointer-coarse:py-1"
                >
                  {text}
                </Link>
              ) : (
                <span>{text}</span>
              )}
            </li>
          ))}
        </ul>
      )}
    </section>
  );
}
