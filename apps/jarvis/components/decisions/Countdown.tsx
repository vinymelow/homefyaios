'use client';

import { Clock } from 'lucide-react';
import { cn } from '@/lib/cn';
import { remaining } from '@/lib/countdown';
import { useNow } from '@/lib/use-now';

/**
 * Quanto falta para o cartão vencer (§13.3). Passado o prazo a proposta vence e nada acontece (INV-011): por isso o vencido
 * e o urgente (menos de duas horas) chamam a atenção, com ícone e palavra, não só com cor.
 */
export function Countdown({ expiresAt }: { expiresAt: string }) {
  const left = remaining(expiresAt, useNow());
  const alarm = left.expired || left.urgent;
  return (
    <span
      data-testid="countdown"
      data-urgent={alarm}
      className={cn(
        'num inline-flex items-center gap-1 text-xs',
        alarm ? 'text-attention' : 'text-dim',
      )}
    >
      <Clock aria-hidden className="size-3.5" />
      {left.text}
    </span>
  );
}
