'use client';

import { useId, useRef, type KeyboardEvent, type ReactNode } from 'react';
import { cn } from '@/lib/cn';

export interface TabItem<K extends string> {
  key: K;
  label: string;
}

/**
 * Abas acessíveis (WAI-ARIA): setas, Home e End movem o foco entre as abas; só a aba ativa entra na ordem do Tab; o painel
 * é rotulado pela aba. O conteúdo é do chamador, que monta SÓ o painel ativo (cada aba busca os seus dados ao abrir).
 */
export function Tabs<K extends string>({
  label,
  tabs,
  active,
  onChange,
  children,
}: {
  label: string;
  tabs: readonly TabItem<K>[];
  active: K;
  onChange: (key: K) => void;
  children: ReactNode;
}) {
  const base = useId();
  const refs = useRef(new Map<K, HTMLButtonElement>());
  const tabId = (key: K) => `${base}-tab-${key}`;
  const panelId = (key: K) => `${base}-panel-${key}`;

  function onKeyDown(event: KeyboardEvent, index: number) {
    const last = tabs.length - 1;
    const target =
      event.key === 'ArrowRight'
        ? index === last
          ? 0
          : index + 1
        : event.key === 'ArrowLeft'
          ? index === 0
            ? last
            : index - 1
          : event.key === 'Home'
            ? 0
            : event.key === 'End'
              ? last
              : null;
    if (target === null) return;
    event.preventDefault();
    const next = tabs[target];
    if (!next) return;
    onChange(next.key);
    refs.current.get(next.key)?.focus();
  }

  return (
    <div className="flex flex-col gap-4">
      <div
        role="tablist"
        aria-label={label}
        className="inline-flex max-w-full gap-0.5 self-start overflow-x-auto rounded-(--radius-control) bg-surface-2 p-0.5 ring-1 ring-border"
      >
        {tabs.map((tab, index) => {
          const selected = tab.key === active;
          return (
            <button
              key={tab.key}
              ref={(node) => {
                if (node) refs.current.set(tab.key, node);
                else refs.current.delete(tab.key);
              }}
              id={tabId(tab.key)}
              role="tab"
              type="button"
              aria-selected={selected}
              aria-controls={panelId(tab.key)}
              tabIndex={selected ? 0 : -1}
              data-testid={`tab-${tab.key}`}
              onClick={() => onChange(tab.key)}
              onKeyDown={(event) => onKeyDown(event, index)}
              className={cn(
                'rounded-[8px] px-3.5 py-1.5 text-sm whitespace-nowrap transition-colors duration-(--motion-ui) pointer-coarse:min-h-11',
                selected
                  ? 'bg-surface font-semibold text-text shadow-card ring-1 ring-border'
                  : 'font-medium text-dim hover:text-text',
              )}
            >
              {tab.label}
            </button>
          );
        })}
      </div>
      <div
        role="tabpanel"
        id={panelId(active)}
        aria-labelledby={tabId(active)}
        tabIndex={0}
        data-testid={`panel-${active}`}
      >
        {children}
      </div>
    </div>
  );
}
