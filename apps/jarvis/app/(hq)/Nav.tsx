'use client';

import { OverviewResponse } from '@homefy/contracts';
import { useQuery } from '@tanstack/react-query';
import { Clapperboard, Columns3, Gauge, ListChecks, Plus, Settings } from 'lucide-react';
import Link from 'next/link';
import { usePathname } from 'next/navigation';
import { apiGet } from '@/lib/api';
import { cn } from '@/lib/cn';
import { useCreativesSummary } from '@/components/creatives/queries';

/** Trilho de navegação. Só lista as telas que já existem; as demais entram com os marcos que as alimentam. */
const ITEMS = [
  { href: '/', label: 'Núcleo', icon: Gauge },
  { href: '/pipeline', label: 'Pipeline', icon: Columns3 },
  { href: '/decisions', label: 'Decisões', icon: ListChecks },
  { href: '/creatives', label: 'Criativos', icon: Clapperboard },
  { href: '/settings', label: 'Configurações', icon: Settings },
] as const;

const waiting = (open: number): string =>
  open === 0
    ? 'Nenhuma decisão esperando você'
    : open === 1
      ? '1 decisão esperando você'
      : `${open} decisões esperando você`;

const reviewWaiting = (count: number): string =>
  count === 0
    ? 'Nenhum vídeo esperando a sua revisão'
    : count === 1
      ? '1 vídeo esperando a sua revisão'
      : `${count} vídeos esperando a sua revisão`;

export function Nav() {
  const pathname = usePathname();
  // A mesma consulta do Núcleo e da faixa de status: uma leitura só, e o SSE a renova quando um cartão abre ou fecha.
  const overview = useQuery({
    queryKey: ['overview'],
    queryFn: () => apiGet('/api/overview', OverviewResponse),
  });
  const open = overview.data?.approvals.open ?? 0;
  // Os vídeos que esperam a revisão do dono: a mesma consulta da tela Criativos, renovada pelo SSE a cada evento de vídeo.
  const creatives = useCreativesSummary();
  const reviewing = creatives.data?.inReview ?? 0;

  return (
    <nav
      aria-label="Principal"
      className="flex gap-1 border-b border-border p-2 md:w-48 md:flex-col md:border-r md:border-b-0"
    >
      {ITEMS.map(({ href, label, icon: Icon }) => {
        const active = href === '/' ? pathname === '/' : pathname.startsWith(href);
        return (
          <Link
            key={href}
            href={href}
            aria-current={active ? 'page' : undefined}
            className={cn(
              'flex items-center gap-2 rounded-(--radius-control) px-3 py-2 text-sm hover:bg-surface-2 pointer-coarse:min-h-11',
              active && 'bg-surface-2 font-medium',
            )}
          >
            <Icon aria-hidden className="size-4" />
            {label}
            {href === '/creatives' && reviewing > 0 ? (
              <span
                data-testid="nav-creatives-count"
                aria-hidden
                className="num ml-auto rounded-full bg-attention px-1.5 text-xs font-medium text-bg"
              >
                {reviewing}
              </span>
            ) : null}
            {href === '/decisions' && open > 0 ? (
              <span
                data-testid="nav-decisions-count"
                aria-hidden
                className="num ml-auto rounded-full bg-attention px-1.5 text-xs font-medium text-bg"
              >
                {open}
              </span>
            ) : null}
          </Link>
        );
      })}
      {/* O "Novo produto" abre como modal sobre qualquer tela (§12.1). */}
      <Link
        href="/submit"
        data-testid="nav-new-product"
        className="flex items-center gap-2 rounded-(--radius-control) border border-border px-3 py-2 text-sm hover:bg-surface-2 md:mt-2 pointer-coarse:min-h-11"
      >
        <Plus aria-hidden className="size-4" />
        Novo produto
      </Link>
      {/* Decisão nova é anunciada, sem roubar o foco (§12.5). */}
      <p role="status" aria-live="polite" data-testid="nav-decisions-live" className="sr-only">
        {overview.data ? waiting(open) : ''}
      </p>
      <p role="status" aria-live="polite" data-testid="nav-creatives-live" className="sr-only">
        {creatives.data ? reviewWaiting(reviewing) : ''}
      </p>
    </nav>
  );
}
