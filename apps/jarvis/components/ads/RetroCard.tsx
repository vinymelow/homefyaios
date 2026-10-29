'use client';

import { formatCents, formatDateTime } from '@/lib/format';
import { ReportFailure } from '../learning/ReportFailure';
import { ErrorState, Skeleton } from '../ui/states';
import { useRetro } from './queries';

/** `2026-10-19` → `19/10`. */
const dayMonth = (day: string): string => `${day.slice(8, 10)}/${day.slice(5, 7)}`;
const pct = (value: number): string => `${value.toFixed(1).replace('.', ',')}%`;

/**
 * A retro da semana (M7, T-713; AGENTS-MANUAL §13): o que o A8 explicou sobre a última semana de segunda a domingo. A margem vem do motor, em
 * centavos inteiros; as três frases são do agente. O que o A8 NÃO viu aparece como "faltou ver", em vez de ser escondido (INV-011). Só mostra.
 */
export function RetroCard() {
  const retro = useRetro();
  if (retro.isPending) return <Skeleton className="h-28 w-full" />;
  if (retro.isError) return <ErrorState error={retro.error} onRetry={() => void retro.refetch()} />;
  const r = retro.data.retro;
  return (
    <section aria-labelledby="retro" data-testid="retro" className="flex flex-col gap-3">
      <h2 id="retro" className="text-base font-medium">
        Retro da semana
        {r ? (
          <span className="num ml-2 text-sm text-dim">
            {dayMonth(r.period.from)} a {dayMonth(r.period.to)}
          </span>
        ) : null}
      </h2>
      {r === null ? (
        <p className="text-sm text-dim" data-testid="retro-empty">
          Ainda não há retro. Ela roda na madrugada de segunda e explica a semana que terminou no
          domingo.
        </p>
      ) : (
        <div className="flex flex-col gap-3 rounded-(--radius-card) border border-border bg-surface p-4">
          <p className="font-semibold break-words" data-testid="retro-headline">
            {r.headline}
          </p>
          <ol className="flex flex-col gap-1 text-sm" data-testid="retro-note">
            {r.ownerNote.map((line, i) => (
              <li key={i} className="break-words">
                {line}
              </li>
            ))}
          </ol>
          <dl
            className="num grid grid-cols-2 gap-x-4 gap-y-1 text-sm sm:grid-cols-3"
            data-testid="retro-margin"
          >
            <Money label="Receita (sem reembolso)" cents={r.margin.revenueCents} />
            <Money label="Custo do produto" cents={r.margin.cogsCents} />
            <Money label="Frete" cents={r.margin.shippingCents} />
            <Money label="Taxas" cents={r.margin.feesCents} />
            <Money label="Anúncios" cents={r.margin.adSpendCents} />
            <div>
              <dt className="text-dim">Margem de contribuição</dt>
              <dd className="font-semibold" data-testid="retro-contribution">
                {formatCents(r.margin.contributionCents)} · {pct(r.margin.contributionPct)}
              </dd>
            </div>
          </dl>
          <p className="text-xs text-dim" data-testid="retro-vs">
            {r.margin.vsBaseline}
            {r.margin.mer === null
              ? ' Sem gasto de anúncio na semana.'
              : ` Receita por dólar de anúncio: ${r.margin.mer.toFixed(2).replace('.', ',')}.`}
          </p>
          {r.dataGaps.length > 0 ? (
            <div data-testid="retro-gaps">
              <p className="text-xs font-medium">Faltou ver</p>
              <ul className="list-disc pl-5 text-xs text-dim">
                {r.dataGaps.map((gap, i) => (
                  <li key={i} className="break-words">
                    {gap}
                  </li>
                ))}
              </ul>
            </div>
          ) : null}
          {r.experiments.length > 0 ? (
            <div data-testid="retro-experiments">
              <p className="text-xs font-medium">Experimentos propostos (nada roda sozinho)</p>
              <ul className="list-disc pl-5 text-xs text-dim">
                {r.experiments.map((e, i) => (
                  <li key={i} className="break-words">
                    {e.hypothesis} — {e.metric}, {e.durationDays} dia
                    {e.durationDays === 1 ? '' : 's'}
                  </li>
                ))}
              </ul>
            </div>
          ) : null}
          <p className="text-xs text-dim">Gravada em {formatDateTime(r.createdAt)}.</p>
          <ReportFailure kind="insight_report" id={r.id} label="A retro da semana" testId="retro" />
        </div>
      )}
    </section>
  );
}

function Money({ label, cents }: { label: string; cents: number }) {
  return (
    <div>
      <dt className="text-dim">{label}</dt>
      <dd>{formatCents(cents)}</dd>
    </div>
  );
}
