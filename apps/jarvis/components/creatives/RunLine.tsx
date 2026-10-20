import type { CreativeRunView } from '@homefy/contracts';
import { CircleAlert, Hourglass, Loader2 } from 'lucide-react';
import Link from 'next/link';
import { runStepText } from '@/lib/creatives';
import { cn } from '@/lib/cn';

/**
 * Onde a rodada de criativos está (o passo do `PLB-CREATIVE-001`) e, se parou, o motivo e para onde ir (a aba Execuções do produto,
 * onde se repete o passo ou se cancela). A frase de por que parou fica lá; aqui só se diz que parou e o código.
 */
export function RunLine({ productId, run }: { productId: string; run: CreativeRunView | null }) {
  if (run === null) return null;
  const blocked = run.state === 'blocked';
  const Icon = blocked ? CircleAlert : run.state === 'waiting' ? Hourglass : Loader2;
  return (
    <p
      data-testid="run-line"
      data-state={run.state}
      className={cn(
        'flex flex-wrap items-center gap-x-2 gap-y-1 text-sm',
        blocked && 'text-attention',
      )}
    >
      <Icon
        aria-hidden
        className={cn(
          'size-4 shrink-0',
          run.state === 'running' && 'animate-spin motion-reduce:animate-none',
        )}
      />
      <span>
        {blocked ? 'A rodada parou' : runStepText(run.step)}
        {blocked && run.blockReason ? ` (${run.blockReason})` : ''}.
      </span>
      {run.state === 'waiting' && run.step === 'approve_round' ? (
        // O cartão da rodada (a porta 4, ADR-043) espera o dono em Decisões: é lá que se aprova, rejeita ou adia.
        <Link
          href="/decisions"
          data-testid="run-decision-link"
          className="text-text underline underline-offset-2"
        >
          Abrir a decisão
        </Link>
      ) : null}
      <Link
        href={`/pipeline/${productId}?aba=execucoes`}
        className="text-text underline underline-offset-2"
      >
        Ver a execução
      </Link>
    </p>
  );
}
