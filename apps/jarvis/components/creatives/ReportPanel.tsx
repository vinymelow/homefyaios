'use client';

import type { CreativeReport, CreativeReportGroup } from '@homefy/contracts';
import { providerLabel } from '@/lib/creatives';
import { formatMicroUsd } from '@/lib/format';
import { ErrorState, Skeleton } from '../ui/states';
import { useCreativesReport } from './queries';

type Totals = CreativeReport['totals'];

/** "9 de 12 (75%)": sem nenhum gerado não há porcentagem para inventar. */
export function share(part: number, whole: number): string {
  return whole === 0 ? '—' : `${part} de ${whole} (${Math.round((part * 100) / whole)}%)`;
}

const money = (micros: number | null): string => (micros === null ? '—' : formatMicroUsd(micros));

/**
 * O relatório do produto (§13.5; G-136): quanto custou, quanto saiu por vídeo APROVADO (o que o dono paga por um vídeo que pode
 * usar), quantos passaram em TODAS as checagens (a barra de 70% do marco) e, com dois provedores, a comparação lado a lado (o
 * bake-off). Os números vêm prontos da Alfred; aqui só se mostram. Sem aprovado a média não se inventa.
 */
export function ReportPanel({ productId }: { productId: string }) {
  const report = useCreativesReport(productId);
  if (report.isPending) return <Skeleton className="h-24 w-full" />;
  if (report.isError)
    return <ErrorState error={report.error} onRetry={() => void report.refetch()} />;
  const { totals, groups } = report.data;
  if (totals.requested === 0) return null;
  return (
    <section
      aria-labelledby="relatorio-titulo"
      data-testid="report-panel"
      className="flex flex-col gap-3 rounded-(--radius-card) border border-border bg-surface shadow-card p-4"
    >
      <h2 id="relatorio-titulo" className="text-base font-medium">
        Custo e qualidade
      </h2>
      <Summary totals={totals} />
      {groups.length > 1 ? <Comparison groups={groups} /> : null}
    </section>
  );
}

function Summary({ totals }: { totals: Totals }) {
  return (
    <dl className="grid gap-x-6 gap-y-2 text-sm sm:grid-cols-2 lg:grid-cols-3">
      <Item label="Vídeos gerados" value={`${totals.generated} de ${totals.requested} pedidos`} />
      <Item
        label="Passaram em todas as checagens"
        testId="report-checks"
        value={share(totals.checksPassed, totals.generated)}
      />
      <Item label="Aprovados · rejeitados" value={`${totals.approved} · ${totals.rejected}`} />
      <Item
        label="Custo dos vídeos gerados"
        testId="report-cost"
        value={money(totals.costUsdMicros)}
      />
      <Item label="Custo por vídeo gerado" value={money(totals.costPerGeneratedUsdMicros)} />
      <Item
        label="Custo por vídeo aprovado"
        testId="report-cost-approved"
        value={
          totals.approved === 0 ? 'ainda sem aprovado' : money(totals.costPerApprovedUsdMicros)
        }
      />
      <Item
        label="Tempo médio do provedor"
        value={totals.avgSecondsToReady === null ? '—' : `${totals.avgSecondsToReady} s`}
      />
    </dl>
  );
}

function Item({ label, value, testId }: { label: string; value: string; testId?: string }) {
  return (
    <div className="flex flex-col">
      <dt className="text-dim">{label}</dt>
      <dd data-testid={testId} className="num">
        {value}
      </dd>
    </div>
  );
}

function Comparison({ groups }: { groups: readonly CreativeReportGroup[] }) {
  return (
    <div className="overflow-x-auto">
      <table data-testid="report-providers" className="w-full text-left text-sm">
        <caption className="mb-1 text-left text-sm text-dim">
          Comparação por provedor (os mesmos roteiros nos dois)
        </caption>
        <thead>
          <tr className="border-b border-border text-dim">
            <th scope="col" className="py-1 pr-3 font-normal">
              Provedor
            </th>
            <th scope="col" className="py-1 pr-3 font-normal">
              Gerados
            </th>
            <th scope="col" className="py-1 pr-3 font-normal">
              Checagens
            </th>
            <th scope="col" className="py-1 pr-3 font-normal">
              Aprovados
            </th>
            <th scope="col" className="py-1 pr-3 font-normal">
              Custo
            </th>
            <th scope="col" className="py-1 pr-3 font-normal">
              Por aprovado
            </th>
            <th scope="col" className="py-1 font-normal">
              Tempo
            </th>
          </tr>
        </thead>
        <tbody>
          {groups.map((group) => (
            <tr
              key={group.key}
              data-testid={`report-provider-${group.key}`}
              className="border-b border-border last:border-0"
            >
              <th scope="row" className="py-1.5 pr-3 font-medium">
                {providerLabel(group.key)}
              </th>
              <td className="num py-1.5 pr-3">{group.generated}</td>
              <td className="num py-1.5 pr-3">{share(group.checksPassed, group.generated)}</td>
              <td className="num py-1.5 pr-3">{group.approved}</td>
              <td className="num py-1.5 pr-3">{money(group.costUsdMicros)}</td>
              <td className="num py-1.5 pr-3">{money(group.costPerApprovedUsdMicros)}</td>
              <td className="num py-1.5">
                {group.avgSecondsToReady === null ? '—' : `${group.avgSecondsToReady} s`}
              </td>
            </tr>
          ))}
        </tbody>
      </table>
    </div>
  );
}
