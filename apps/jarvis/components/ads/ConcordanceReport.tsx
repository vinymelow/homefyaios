'use client';

import Link from 'next/link';
import { RULE_LABEL, agreementLabel } from '@/lib/ads';
import { formatDateTime } from '@/lib/format';
import { ErrorState, Skeleton } from '../ui/states';
import { useShadowReport } from './queries';

/**
 * O relatório de concordância (ADR-047 pontos 1 e 12): o instrumento que dá ao dono os números de corte e de escala. Por regra, quantas
 * vezes o Alfred TERIA agido e quantas vezes o dono concordou, e as regras que ainda não existem porque falta um número seu.
 */
export function ConcordanceReport() {
  const report = useShadowReport();
  if (report.isPending) return <Skeleton className="h-24 w-full" />;
  if (report.isError)
    return <ErrorState error={report.error} onRetry={() => void report.refetch()} />;
  const data = report.data;
  return (
    <section
      aria-labelledby="concordancia"
      data-testid="concordance"
      className="flex flex-col gap-3 rounded-(--radius-card) border border-border bg-surface p-4 shadow-card"
    >
      <div className="flex flex-wrap items-baseline justify-between gap-2">
        <h2 id="concordancia" className="text-base font-semibold">
          Quanto você concorda com o Alfred
        </h2>
        <p className="num text-sm" data-testid="concordance-total">
          {agreementLabel(data.agreementBps)}
          <span className="text-dim">
            {' '}
            · {data.answered} de {data.totalFired} respondidas
          </span>
        </p>
      </div>
      {data.since ? <p className="text-xs text-dim">Desde {formatDateTime(data.since)}.</p> : null}
      {data.rows.length === 0 ? (
        <p className="text-sm text-dim" data-testid="concordance-empty">
          Ainda não houve nada a comparar. Quando o Alfred apontar o que faria, as suas respostas
          aparecem aqui.
        </p>
      ) : (
        <ul className="flex flex-col divide-y divide-border">
          {data.rows.map((row) => (
            <li
              key={row.rule}
              data-testid={`rule-${row.rule}`}
              className="flex flex-wrap items-baseline justify-between gap-2 py-2 text-sm"
            >
              <span className="min-w-0 flex-1 basis-56">{RULE_LABEL[row.rule]}</span>
              <span className="num text-dim">
                {row.fired} {row.fired === 1 ? 'vez' : 'vezes'} · {row.agree} concordo ·{' '}
                {row.disagree} não · {row.unanswered} sem resposta
              </span>
              <span className="num font-semibold">{agreementLabel(row.agreementBps)}</span>
            </li>
          ))}
        </ul>
      )}
      {data.inactive.length > 0 ? (
        <div data-testid="concordance-inactive" className="flex flex-col gap-1 text-sm">
          <p className="font-medium">Regras que ainda não rodam: falta um número seu</p>
          <ul className="flex flex-col gap-1 text-dim">
            {data.inactive.map((item) => (
              <li key={item.rule}>
                {RULE_LABEL[item.rule as keyof typeof RULE_LABEL] ?? item.rule}:{' '}
                <span className="num">{item.missing.join(', ')}</span>
              </li>
            ))}
          </ul>
          <p>
            <Link className="underline" href="/settings">
              Definir em Configurações
            </Link>
          </p>
        </div>
      ) : null}
    </section>
  );
}
