'use client';

import { X } from 'lucide-react';
import Link from 'next/link';
import { actionLabel, RISK_LABEL } from '@/lib/decisions';
import { Countdown } from '../decisions/Countdown';
import { useApprovalCard } from '../decisions/queries';
import { Button } from '../ui/button';
import { Skeleton } from '../ui/states';

/** O cartão que o modelo pediu para mostrar (`show_card`) enquanto fala: um resumo curto e o caminho para a tela inteira. */
export function ShownCard({ code, onDismiss }: { code: number; onDismiss: () => void }) {
  const card = useApprovalCard(code);
  return (
    <section
      aria-label={`Cartão ${code} mostrado pelo Jarvis`}
      data-testid="voice-shown-card"
      className="rounded-(--radius-card) border border-border bg-surface-2 p-3 text-sm"
    >
      <div className="flex items-start justify-between gap-2">
        <p className="font-medium">Cartão #{code}</p>
        <Button size="sm" variant="ghost" aria-label="Fechar o cartão" onClick={onDismiss}>
          <X aria-hidden className="size-4" />
        </Button>
      </div>
      {card.isPending ? (
        <Skeleton className="mt-2 h-10 w-full" />
      ) : card.isError ? (
        <p className="mt-1 text-dim">Não consegui abrir este cartão agora.</p>
      ) : (
        <>
          <p className="mt-1">
            {actionLabel(card.data.actionType)}
            {card.data.product ? ` · ${card.data.product.title}` : ''}
          </p>
          <p className="mt-1 flex flex-wrap items-center gap-x-3 text-xs text-dim">
            <span>{RISK_LABEL[card.data.risk]}</span>
            {card.data.status === 'awaiting_approval' ? (
              <Countdown expiresAt={card.data.expiresAt} />
            ) : null}
          </p>
        </>
      )}
      <Link
        href={`/decisions/${code}`}
        className="mt-2 inline-block text-sm underline pointer-coarse:py-2"
      >
        Abrir o cartão inteiro
      </Link>
    </section>
  );
}
