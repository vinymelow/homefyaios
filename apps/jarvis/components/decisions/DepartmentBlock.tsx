'use client';

import { ChevronRight } from 'lucide-react';
import { useId, type ReactNode } from 'react';
import { cn } from '@/lib/cn';
import type { AnyDepartment } from '@/lib/departments';
import { Countdown } from './Countdown';

/**
 * Um bloco de departamento da tela Decisões (ADR-042), como os do Painel: o cabeçalho diz o departamento, o que ele faz, quantos
 * cartões tem e (nos abertos) quando vence o primeiro; clicar recolhe e abre. O botão é o cabeçalho (`aria-expanded`), e o
 * conteúdo recolhido fica escondido de verdade (nem leitor de tela nem teclado chegam nele).
 */
export function DepartmentBlock({
  department,
  count,
  earliestExpiresAt,
  collapsed,
  onToggle,
  children,
}: {
  department: AnyDepartment;
  count: number;
  /** O prazo que vence primeiro entre os cartões do bloco; só a lista de abertos informa. */
  earliestExpiresAt?: string;
  collapsed: boolean;
  onToggle: () => void;
  children: ReactNode;
}) {
  const bodyId = useId();
  const Icon = department.icon;
  return (
    <section
      data-testid="department-block"
      data-department={department.id}
      className="overflow-hidden rounded-(--radius-card) border border-border bg-surface shadow-card"
    >
      <h2 className="m-0 text-sm">
        <button
          type="button"
          aria-expanded={!collapsed}
          aria-controls={bodyId}
          onClick={onToggle}
          className="flex w-full flex-wrap items-center gap-x-3 gap-y-1.5 border-b border-border bg-surface-2 px-3.5 py-2.5 text-left transition-colors duration-(--motion-ui) hover:bg-accent-bg aria-[expanded=false]:border-b-transparent pointer-coarse:min-h-12"
        >
          <span
            aria-hidden
            className="order-1 grid size-8 shrink-0 place-items-center rounded-[9px] bg-accent-bg text-accent"
          >
            <Icon className="size-[17px]" strokeWidth={1.7} />
          </span>
          <span className="order-2 min-w-0 flex-1 basis-40">
            <span className="block text-sm font-bold tracking-[-0.02em]">{department.name}</span>
            <span className="block text-[12.5px] font-normal text-dim">{department.short}</span>
          </span>
          <span className="order-4 flex shrink-0 items-center gap-2.5 max-sm:basis-full max-sm:pl-11 sm:order-3">
            {earliestExpiresAt ? <Countdown expiresAt={earliestExpiresAt} /> : null}
            <span
              data-testid="department-count"
              className="num rounded-(--radius-chip) bg-accent-bg px-2 py-1 text-xs leading-none font-bold text-accent"
            >
              {count === 1 ? '1 cartão' : `${count} cartões`}
            </span>
          </span>
          <ChevronRight
            aria-hidden
            className={cn(
              'order-3 size-4 shrink-0 text-dim transition-transform duration-(--motion-ui) sm:order-4',
              !collapsed && 'rotate-90',
            )}
          />
        </button>
      </h2>
      <div id={bodyId} hidden={collapsed}>
        {children}
      </div>
    </section>
  );
}
