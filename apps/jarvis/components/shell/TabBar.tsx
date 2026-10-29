'use client';

import { Ellipsis, Plus, X } from 'lucide-react';
import Link from 'next/link';
import { usePathname } from 'next/navigation';
import { useEffect, useId, useRef } from 'react';
import { cn } from '@/lib/cn';
import { DEFAULT_LAYOUT, type LayoutMode } from '@/lib/layout';
import { isActive, navItemsFor, SOON, tabBarFor, type NavItem } from '@/lib/nav';
import { NavCount } from './NavCount';
import { useNavCounts } from './useNavCounts';

/**
 * A barra inferior do celular (abaixo de 640 px, ADR-042; M12: ADR-054 ponto 1). Na barra antiga: os quatro atalhos mais usados e "Mais", que
 * abre uma folha com o resto (Configurações, "Novo produto" e o que ainda vem). No M12: Jarvis, System Control e Ajustes (o menu é a própria
 * tela Ajustes, sem folha). Acima de 640 px ela some e a barra lateral assume. A folha é um `<dialog>` modal: o foco fica preso nela e Esc fecha.
 */
export function TabBar({ layout = DEFAULT_LAYOUT }: { layout?: LayoutMode }) {
  const pathname = usePathname();
  const counts = useNavCounts();
  const sheet = useRef<HTMLDialogElement>(null);
  const titleId = useId();
  const classic = layout === 'classic';
  const items = navItemsFor(layout);
  const tabIds = tabBarFor(layout);
  const tabs = tabIds
    .map((id) => items.find((item) => item.id === id))
    .filter((item): item is NavItem => item !== undefined);
  const more = classic ? items.filter((item) => !tabIds.includes(item.id)) : [];
  const inTabs = tabs.some((item) => isActive(item.href, pathname));

  // Navegou (por um link da folha ou da barra): a folha fecha.
  useEffect(() => {
    sheet.current?.close();
  }, [pathname]);

  const countOf = (id: NavItem['id']): { value: number; testId: string } | null =>
    id === 'decisions' || id === 'system_control'
      ? { value: counts.decisions, testId: 'tab-decisions-count' }
      : id === 'creatives'
        ? { value: counts.reviewing, testId: 'tab-creatives-count' }
        : null;

  return (
    <>
      <nav
        aria-label="Principal (celular)"
        data-layout={layout}
        className="fixed inset-x-0 bottom-0 z-30 flex justify-around gap-0.5 border-t border-border glass px-2 pt-1.5 pb-[calc(0.375rem+env(safe-area-inset-bottom,0px))] sm:hidden"
      >
        {tabs.map(({ id, href, label, icon: Icon }) => {
          const active = isActive(href, pathname);
          const count = countOf(id);
          return (
            <Link
              key={id}
              href={href}
              aria-current={active ? 'page' : undefined}
              className={cn(
                'relative grid min-h-13 min-w-0 flex-1 justify-items-center content-center gap-0.5 rounded-(--radius-control) px-0.5 text-[11.5px] font-semibold',
                active ? 'text-accent' : 'text-dim',
              )}
            >
              <Icon aria-hidden className="size-5" strokeWidth={1.7} />
              {label}
              {count ? (
                <NavCount
                  value={count.value}
                  testId={count.testId}
                  className="absolute top-0.5 right-[calc(50%-1.75rem)]"
                />
              ) : null}
            </Link>
          );
        })}
        {classic ? (
          <button
            type="button"
            aria-haspopup="dialog"
            data-testid="tab-more"
            onClick={() => sheet.current?.showModal()}
            className={cn(
              'grid min-h-13 min-w-0 flex-1 justify-items-center content-center gap-0.5 rounded-(--radius-control) px-0.5 text-[11.5px] font-semibold',
              inTabs ? 'text-dim' : 'text-accent',
            )}
          >
            <Ellipsis aria-hidden className="size-5" strokeWidth={1.7} />
            Mais
          </button>
        ) : null}
      </nav>

      {classic ? (
        <dialog
          ref={sheet}
          data-testid="tab-sheet"
          aria-labelledby={titleId}
          className="sheet m-0 mt-auto max-h-[80dvh] w-screen max-w-none rounded-t-(--radius-card) border-0 bg-surface p-0 text-text backdrop:bg-black/50 sm:hidden"
        >
          <div className="grid gap-1 px-4 pt-3.5 pb-[calc(1.125rem+env(safe-area-inset-bottom,0px))]">
            <h2 id={titleId} className="sr-only">
              Mais telas
            </h2>
            <Link
              href="/submit"
              data-testid="tab-new-product"
              className="flex min-h-12 items-center gap-3 rounded-(--radius-control) bg-accent px-3 text-[15px] font-semibold text-on-accent"
            >
              <Plus aria-hidden className="size-5" />
              Novo produto
            </Link>
            {more.map(({ id, href, label, icon: Icon }) => (
              <Link
                key={id}
                href={href}
                aria-current={isActive(href, pathname) ? 'page' : undefined}
                className={cn(
                  'flex min-h-12 items-center gap-3 rounded-(--radius-control) px-3 text-[15px]',
                  isActive(href, pathname) ? 'bg-accent-bg font-semibold text-accent' : 'text-text',
                )}
              >
                <Icon aria-hidden className="size-5" strokeWidth={1.7} />
                {label}
              </Link>
            ))}
            <p className="mt-2 px-3 text-[11px] font-bold tracking-[0.12em] text-dim uppercase">
              Em breve
            </p>
            <ul className="grid gap-1">
              {SOON.map(({ label, milestone, icon: Icon }) => (
                <li
                  key={label}
                  className="flex min-h-12 items-center gap-3 px-3 text-[15px] text-dim"
                >
                  <Icon aria-hidden className="size-5" strokeWidth={1.7} />
                  {label}
                  <span className="ml-auto rounded-(--radius-chip) border border-dashed border-border px-1.5 py-0.5 text-[11px] font-semibold">
                    {milestone}
                  </span>
                </li>
              ))}
            </ul>
            <button
              type="button"
              onClick={() => sheet.current?.close()}
              className="mt-1 flex min-h-12 items-center gap-3 rounded-(--radius-control) px-3 text-[15px] text-text"
            >
              <X aria-hidden className="size-5" strokeWidth={1.7} />
              Fechar
            </button>
          </div>
        </dialog>
      ) : null}
    </>
  );
}
