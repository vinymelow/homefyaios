'use client';

import { Plus } from 'lucide-react';
import Link from 'next/link';
import { usePathname } from 'next/navigation';
import { Brand } from '@/components/shell/BrandMark';
import { NavCount } from '@/components/shell/NavCount';
import { useNavCounts } from '@/components/shell/useNavCounts';
import { buttonVariants } from '@/components/ui/button';
import { cn } from '@/lib/cn';
import { DEFAULT_LAYOUT, type LayoutMode } from '@/lib/layout';
import { isActive, navGroupsFor, SOON, type NavItem } from '@/lib/nav';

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

const GROUP_LABEL =
  'mb-1.5 px-3 text-[11px] font-bold tracking-[0.12em] text-dim uppercase max-lg:sr-only';

/**
 * A barra lateral (§12.1, ADR-042; M12: ADR-054 ponto 1): marca, "Novo produto", os grupos do modo (Jarvis, System Control e Ajustes; ou, na
 * barra antiga, Operação e Sistema), o que ainda vem e quem está logado.
 * De 640 a 1023 px encolhe para os ícones (o nome continua para o leitor de tela); abaixo de 640 px some e a `TabBar` assume.
 * As regiões vivas ficam FORA da barra: ela é `display: none` no celular, e um leitor de tela não leria o que está escondido.
 */
export function Nav({
  operatorName,
  layout = DEFAULT_LAYOUT,
}: {
  operatorName?: string;
  layout?: LayoutMode;
}) {
  const pathname = usePathname();
  const counts = useNavCounts();
  const groups = navGroupsFor(layout);
  // Os cartões abertos contam nas Decisões (barra antiga) e no System Control (M12), que é onde se respondem.
  const countOf = (id: NavItem['id']): { value: number; testId: string } | null =>
    id === 'decisions' || id === 'system_control'
      ? { value: counts.decisions, testId: 'nav-decisions-count' }
      : id === 'creatives'
        ? { value: counts.reviewing, testId: 'nav-creatives-count' }
        : null;

  return (
    <>
      <div className="sticky top-0 hidden h-dvh w-17 shrink-0 flex-col gap-5 overflow-y-auto border-r border-border glass px-2 py-5 sm:flex lg:w-53 lg:px-3.5 xl:w-61">
        <Brand />
        {/* O "Novo produto" abre como modal sobre qualquer tela (§12.1). */}
        <Link
          href="/submit"
          data-testid="nav-new-product"
          className={cn(buttonVariants({ variant: 'secondary' }), 'w-full max-lg:px-0')}
        >
          <Plus aria-hidden className="size-4" />
          <span className="max-lg:sr-only">Novo produto</span>
        </Link>
        <nav aria-label="Principal" data-layout={layout} className="flex flex-col gap-5">
          {groups.map((group, index) => (
            <div
              key={group.id}
              className={cn(index > 0 && 'max-lg:border-t max-lg:border-border max-lg:pt-3')}
            >
              <p id={`nav-group-${group.id}`} className={GROUP_LABEL}>
                {group.label}
              </p>
              <ul aria-labelledby={`nav-group-${group.id}`} className="flex flex-col gap-0.5">
                {group.items.map((item) => {
                  const active = isActive(item.href, pathname);
                  const count = countOf(item.id);
                  return (
                    <li key={item.id}>
                      <Link
                        href={item.href}
                        aria-current={active ? 'page' : undefined}
                        className={cn(
                          'relative flex min-h-10.5 items-center gap-3 rounded-full px-3 py-2.5 text-sm font-medium text-dim transition-colors duration-(--motion-ui) hover:bg-surface-2 hover:text-text max-lg:justify-center max-lg:px-0 pointer-coarse:min-h-11',
                          active &&
                            'bg-accent font-semibold text-on-accent hover:bg-accent hover:text-on-accent',
                        )}
                      >
                        <item.icon aria-hidden className="size-[17px] shrink-0" strokeWidth={1.7} />
                        <span className="max-lg:sr-only">{item.label}</span>
                        {count ? (
                          <NavCount
                            value={count.value}
                            testId={count.testId}
                            className="ml-auto max-lg:absolute max-lg:top-1 max-lg:right-1.5 max-lg:ml-0"
                          />
                        ) : null}
                      </Link>
                    </li>
                  );
                })}
              </ul>
            </div>
          ))}
          {/* O que o roteiro já nomeia e ainda não existe: não é link, e o marco que entrega cada tela vem escrito. No M12 fica no menu Ajustes. */}
          <div
            className={cn('max-lg:hidden', layout !== 'classic' && 'hidden')}
            data-testid="nav-soon"
          >
            <p id="nav-group-soon" className={GROUP_LABEL}>
              Em breve
            </p>
            <ul aria-labelledby="nav-group-soon" className="flex flex-col gap-0.5">
              {SOON.map(({ label, milestone, icon: Icon }) => (
                <li
                  key={label}
                  className="flex min-h-10.5 items-center gap-3 px-3 py-2.5 text-sm text-dim"
                >
                  <Icon aria-hidden className="size-[17px] shrink-0" strokeWidth={1.7} />
                  {label}
                  <span className="ml-auto rounded-(--radius-chip) border border-dashed border-border px-1.5 py-0.5 text-[11px] leading-none font-semibold">
                    {milestone}
                  </span>
                </li>
              ))}
            </ul>
          </div>
        </nav>
        {operatorName ? (
          <div className="mt-auto flex items-center gap-2.5 px-1.5 max-lg:justify-center max-lg:px-0">
            <span
              aria-hidden
              className="grid size-9 shrink-0 place-items-center rounded-full bg-accent-bg font-bold text-accent"
            >
              {operatorName.trim().charAt(0).toUpperCase() || 'D'}
            </span>
            <p className="min-w-0 max-lg:sr-only">
              <strong className="block truncate text-[13px] font-semibold">{operatorName}</strong>
              <small className="block text-xs text-dim">Aprovação humana</small>
            </p>
          </div>
        ) : null}
      </div>
      {/* Decisão e vídeo novos são anunciados, sem roubar o foco (§12.5). */}
      <p role="status" aria-live="polite" data-testid="nav-decisions-live" className="sr-only">
        {counts.decisionsLoaded ? waiting(counts.decisions) : ''}
      </p>
      <p role="status" aria-live="polite" data-testid="nav-creatives-live" className="sr-only">
        {counts.creativesLoaded ? reviewWaiting(counts.reviewing) : ''}
      </p>
    </>
  );
}
