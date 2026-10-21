'use client';

import type { DiscoverySelectResponse } from '@homefy/contracts';
import { CheckCircle2, ListChecks } from 'lucide-react';
import Link from 'next/link';
import {
  SELECT_COST_WARNING,
  SELECT_LIMIT_TEXT,
  SELECT_MAX,
  SELECT_NO_COST_WARNING,
  selectDoneMessage,
  selectError,
} from '@/lib/discovery';
import { Button } from '../ui/button';

interface SelectBarProps {
  /** Quantos candidatos estão marcados (e ainda escolhíveis). */
  count: number;
  /** Algum custo digitado que não é um valor em dólar. */
  hasInvalidCost: boolean;
  /** Algum marcado sem custo: o A1 vai parar e pedir o dado. */
  hasMissingCost: boolean;
  pending: boolean;
  stale: boolean;
  done: DiscoverySelectResponse | undefined;
  error: unknown;
  failed: boolean;
  onSubmit: () => void;
}

/**
 * A barra da porta 1, logo abaixo da lista: "Seguir com N marcados". A tela só leva a escolha do dono; quem cria o produto e abre o
 * fluxo é a Alfred. Tudo-ou-nada: em erro nada foi criado e as marcações ficam.
 */
export function SelectBar({
  count,
  hasInvalidCost,
  hasMissingCost,
  pending,
  stale,
  done,
  error,
  failed,
  onSubmit,
}: SelectBarProps) {
  const overLimit = count > SELECT_MAX;
  const disabled = count === 0 || overLimit || hasInvalidCost || pending || stale;

  return (
    <form
      data-testid="select-bar"
      className="flex flex-col gap-2 rounded-(--radius-card) border border-border bg-surface p-4 shadow-card"
      onSubmit={(event) => {
        event.preventDefault();
        if (!disabled) onSubmit();
      }}
    >
      <p data-testid="select-warning" className="text-sm text-dim">
        {SELECT_COST_WARNING}
        {hasMissingCost ? ` ${SELECT_NO_COST_WARNING}` : ''}
      </p>
      <div className="flex flex-wrap items-center gap-2">
        <Button type="submit" variant="primary" data-testid="select-submit" disabled={disabled}>
          <ListChecks aria-hidden className="size-4" />
          {pending ? 'Enviando…' : `Seguir com ${count} ${count === 1 ? 'marcado' : 'marcados'}`}
        </Button>
        <span
          data-testid="select-limit"
          className={overLimit ? 'text-sm text-attention' : 'text-sm text-dim'}
        >
          {SELECT_LIMIT_TEXT}
        </span>
      </div>
      {done ? (
        <p role="status" data-testid="select-done" className="flex items-center gap-2 text-sm">
          <CheckCircle2 aria-hidden className="size-4 shrink-0 text-ok" />
          <span>
            {selectDoneMessage(done.items.length)}.{' '}
            <Link
              href="/pipeline"
              data-testid="select-pipeline-link"
              className="font-semibold text-accent underline underline-offset-2"
            >
              Abrir o Pipeline
            </Link>
          </span>
        </p>
      ) : null}
      {failed ? (
        <p role="alert" data-testid="select-error" className="text-sm text-attention">
          {selectError(error)}
        </p>
      ) : null}
    </form>
  );
}
