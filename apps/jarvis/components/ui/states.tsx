import { AlertTriangle, Inbox } from 'lucide-react';
import type { ReactNode } from 'react';
import { ApiError, UserFacingError } from '@/lib/api';
import { Button } from './button';

/** Estados padronizados de toda tela (§13): carregando, vazio e erro. */
export function Skeleton({ className = 'h-4 w-full' }: { className?: string }) {
  return (
    <div
      aria-hidden
      className={`animate-pulse rounded-(--radius-control) bg-surface-2 ${className}`}
    />
  );
}

export function EmptyState({ title, children }: { title: string; children?: ReactNode }) {
  return (
    <div className="flex flex-col items-center gap-2 py-8 text-center text-dim">
      <Inbox aria-hidden className="size-6" />
      <p className="font-medium text-text">{title}</p>
      {children ? <p className="max-w-prose text-sm">{children}</p> : null}
    </div>
  );
}

/** Faixa "dados podem estar atrasados" quando o tempo real caiu (§12.2): as decisões ficam desativadas até voltar. */
export function StaleBanner() {
  return (
    <p
      role="status"
      data-testid="stale-banner"
      className="rounded-(--radius-control) border border-border bg-surface-2 px-3 py-2 text-sm"
    >
      Os dados podem estar atrasados: a conexão em tempo real caiu. As decisões ficam desativadas
      até ela voltar.
    </p>
  );
}

export function ErrorState({ error, onRetry }: { error: unknown; onRetry?: () => void }) {
  const message =
    error instanceof ApiError || error instanceof UserFacingError
      ? error.message
      : 'Algo deu errado.';
  const instance = error instanceof ApiError ? error.instance : undefined;
  return (
    <div role="alert" className="flex flex-col items-center gap-3 py-8 text-center">
      <AlertTriangle aria-hidden className="size-6 text-attention" />
      <p className="font-medium">{message}</p>
      {instance ? <p className="num text-xs text-dim">id da requisição: {instance}</p> : null}
      {onRetry ? (
        <Button size="sm" onClick={onRetry}>
          Tentar de novo
        </Button>
      ) : null}
    </div>
  );
}
