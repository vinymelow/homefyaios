'use client';

import {
  DASHBOARD_PERIODS,
  type DashboardPeriod,
  type DashboardResponse,
} from '@homefy/contracts/dashboard';
import { useState } from 'react';
import { cpaVersusBreakeven, roasLabel } from '@/lib/ads';
import { PERIOD_LABEL, missingLabel, signedBpsLabel, useDashboard } from '@/lib/dashboard';
import { formatCents, formatDateTime, formatMicroUsd } from '@/lib/format';
import { STAGE_LABEL } from '@/lib/pipeline';
import { selectIsStale, useJarvisStore } from '@/lib/store';
import { pillClass } from '../ui/badges';
import { PageHead } from '../ui/page-head';
import { EmptyState, ErrorState, Skeleton, StaleBanner } from '../ui/states';
import { Tabs } from '../ui/tabs';

const CARD = 'rounded-(--radius-card) border border-border bg-surface p-4';

/**
 * O Painel (ADR-069; T-1532): os números principais do negócio num período. O essencial primeiro (vendas, margem de contribuição, anúncios,
 * custo do sistema), depois a conta da margem e os produtos. Só mostra: nada aqui muda a loja ou os anúncios. Sem dado, diz o que falta (INV-011).
 */
export function Dashboard() {
  const [period, setPeriod] = useState<DashboardPeriod>('today');
  const stale = useJarvisStore(selectIsStale);
  return (
    <div className="mx-auto flex w-full max-w-5xl flex-col gap-5 p-4">
      <PageHead
        eyebrow="Ao vivo"
        title="Painel"
        description="Vendas, margem de contribuição e anúncios. Atualiza sozinho a cada pedido e a cada minuto."
      />
      {stale ? <StaleBanner /> : null}
      <Tabs
        label="Período"
        tabs={DASHBOARD_PERIODS.map((key) => ({ key, label: PERIOD_LABEL[key] }))}
        active={period}
        onChange={setPeriod}
      >
        <PeriodView period={period} />
      </Tabs>
    </div>
  );
}

function PeriodView({ period }: { period: DashboardPeriod }) {
  const query = useDashboard(period);
  if (query.isPending)
    return (
      <div className="flex flex-col gap-3" data-testid="dashboard-loading">
        <Skeleton className="h-24 w-full" />
        <Skeleton className="h-40 w-full" />
      </div>
    );
  if (query.isError) return <ErrorState error={query.error} onRetry={() => void query.refetch()} />;
  const d = query.data;
  return (
    <div className="flex flex-col gap-5" data-testid="dashboard">
      {d.sales.lastOrderAt === null ? <NoStoreYet /> : null}
      <Tiles d={d} />
      <MarginBreakdown d={d} />
      <Ads d={d} />
      <Products d={d} />
      <SystemCost d={d} />
      <p className="text-xs text-dim">
        Dias no fuso da loja ({d.period.timeZone}). Atualizado às {formatDateTime(d.generatedAt)}.
      </p>
    </div>
  );
}

function NoStoreYet() {
  return (
    <p
      data-testid="dashboard-no-orders"
      className="rounded-(--radius-control) border border-border bg-surface-2 px-3 py-2 text-sm"
    >
      Nenhum pedido chegou ainda. Conecte a Shopify em <strong>Conexões</strong> (app de leitura)
      para as vendas aparecerem aqui.
    </p>
  );
}

function Tile({
  label,
  value,
  sub,
  testId,
  tone,
}: {
  label: string;
  value: string;
  sub?: string;
  testId: string;
  tone?: 'ok' | 'danger';
}) {
  const color = tone === 'danger' ? 'text-attention' : tone === 'ok' ? 'text-ok' : '';
  return (
    <div className={`${CARD} flex min-w-0 flex-col gap-1`} data-testid={testId}>
      <p className="text-xs font-semibold text-dim">{label}</p>
      <p className={`num text-2xl font-bold break-words ${color}`}>{value}</p>
      {sub ? <p className="num text-xs text-dim">{sub}</p> : null}
    </div>
  );
}

function Tiles({ d }: { d: DashboardResponse }) {
  const m = d.margin;
  return (
    <div className="grid grid-cols-2 gap-3 lg:grid-cols-4">
      <Tile
        testId="tile-sales"
        label="Vendas"
        value={formatCents(d.sales.grossCents)}
        sub={`${d.sales.orders} pedido${d.sales.orders === 1 ? '' : 's'} · ticket ${
          d.sales.averageOrderCents === null ? '—' : formatCents(d.sales.averageOrderCents)
        }`}
      />
      {m.status === 'ok' ? (
        <Tile
          testId="tile-margin"
          label="Margem de contribuição"
          value={formatCents(m.contributionCents)}
          sub={signedBpsLabel(m.contributionBps)}
          tone={m.contributionCents < 0 ? 'danger' : m.contributionCents > 0 ? 'ok' : undefined}
        />
      ) : (
        <Tile
          testId="tile-margin"
          label="Margem de contribuição"
          value="—"
          sub="Falta dado (veja abaixo)"
        />
      )}
      <Tile
        testId="tile-ads"
        label="Anúncios"
        value={d.ads.connected ? formatCents(d.ads.spendCents) : 'Sem conta'}
        sub={d.ads.connected ? `ROAS ${roasLabel(d.ads.roasMilli)}` : 'Meta não conectada'}
      />
      <Tile
        testId="tile-system"
        label="Custo do sistema"
        value={formatMicroUsd(d.systemCost.totalMicros)}
        sub="IA, mídia e raspagem"
      />
    </div>
  );
}

function MarginBreakdown({ d }: { d: DashboardResponse }) {
  const m = d.margin;
  return (
    <section aria-labelledby="margem" className="flex flex-col gap-2">
      <h2 id="margem" className="text-base font-medium">
        Margem de contribuição
      </h2>
      {m.status === 'missing' ? (
        <div className={CARD} data-testid="margin-missing">
          <p className="text-sm font-medium">Sem número até definir:</p>
          <ul className="mt-1 list-disc pl-5 text-sm text-dim">
            {m.missing.map((key) => (
              <li key={key} className="break-words">
                {missingLabel(key, new Map(d.products.map((p) => [p.productId, p.title])))}
              </li>
            ))}
          </ul>
          <p className="mt-2 text-xs text-dim">
            Custos em Pipeline → produto; taxas em Configurações. Sem eles, o Alfred não inventa a
            margem.
          </p>
        </div>
      ) : (
        <dl
          className={`${CARD} num grid grid-cols-2 gap-x-4 gap-y-1 text-sm sm:grid-cols-3`}
          data-testid="margin-ok"
        >
          <Line label="Receita (sem reembolso)" cents={m.revenueCents} />
          <Line label="Custo do produto" cents={-m.cogsCents} />
          <Line label="Frete" cents={-m.shippingCents} />
          <Line label="Taxas" cents={-m.feesCents} />
          <Line label="Anúncios" cents={-m.adSpendCents} />
          <div>
            <dt className="text-dim">= Margem</dt>
            <dd className="font-semibold" data-testid="margin-contribution">
              {formatCents(m.contributionCents)} · {signedBpsLabel(m.contributionBps)}
            </dd>
          </div>
        </dl>
      )}
      {d.ads.openDays > 0 ? (
        <p className="text-xs text-dim" data-testid="margin-open-days">
          O gasto de anúncio de {d.ads.openDays} dia{d.ads.openDays === 1 ? '' : 's'} ainda pode
          mudar (o dia não fechou na Meta).
        </p>
      ) : null}
    </section>
  );
}

function Line({ label, cents }: { label: string; cents: number }) {
  return (
    <div>
      <dt className="text-dim">{label}</dt>
      <dd>{formatCents(cents)}</dd>
    </div>
  );
}

function Ads({ d }: { d: DashboardResponse }) {
  const a = d.ads;
  return (
    <section aria-labelledby="anuncios-painel" className="flex flex-col gap-2">
      <h2 id="anuncios-painel" className="text-base font-medium">
        Anúncios
      </h2>
      {!a.connected ? (
        <p className="text-sm text-dim" data-testid="ads-not-connected">
          Nenhuma conta de anúncio conectada. Quando a Meta entrar, gasto, ROAS e CPA aparecem aqui
          (a Meta atualiza a cada 3 h).
        </p>
      ) : (
        <div
          className={`${CARD} flex flex-wrap items-center gap-x-6 gap-y-2 text-sm`}
          data-testid="ads-block"
        >
          <span className="num">Gasto {formatCents(a.spendCents)}</span>
          <span className="num">Compras {a.purchases}</span>
          <span className="num">ROAS {roasLabel(a.roasMilli)}</span>
          <span className="num">CPA {a.cpaCents === null ? '—' : formatCents(a.cpaCents)}</span>
          <span className="text-xs text-dim">
            {a.lastMetricsAt === null ? 'nunca lida' : `lida ${formatDateTime(a.lastMetricsAt)}`}
          </span>
          {a.stale ? (
            <span className={pillClass('warn')} data-testid="ads-stale">
              Dado velho: sem escala
            </span>
          ) : null}
        </div>
      )}
    </section>
  );
}

function Products({ d }: { d: DashboardResponse }) {
  return (
    <section aria-labelledby="produtos-painel" className="flex flex-col gap-2">
      <h2 id="produtos-painel" className="text-base font-medium">
        Produtos no caminho do anúncio
      </h2>
      {d.products.length === 0 ? (
        <EmptyState title="Nenhum produto com página no ar ainda">
          Aparecem aqui os produtos da página publicada em diante, e qualquer um que vendeu ou
          gastou no período.
        </EmptyState>
      ) : (
        <div className="overflow-x-auto rounded-(--radius-card) border border-border bg-surface">
          <table className="num w-full min-w-[560px] text-sm" data-testid="dashboard-products">
            <thead className="text-left text-xs text-dim">
              <tr>
                <th className="px-3 py-2 font-medium">Produto</th>
                <th className="px-3 py-2 font-medium">Estágio</th>
                <th className="px-3 py-2 text-right font-medium">Vendidos</th>
                <th className="px-3 py-2 text-right font-medium">Receita</th>
                <th className="px-3 py-2 text-right font-medium">Gasto</th>
                <th className="px-3 py-2 font-medium">CPA × equilíbrio</th>
              </tr>
            </thead>
            <tbody>
              {d.products.map((p) => {
                const cpa = p.purchases > 0 ? Math.round(p.adSpendCents / p.purchases) : null;
                const verdict = cpaVersusBreakeven(
                  { cpaCents: cpa, purchases: p.purchases },
                  p.breakevenCpaCents,
                );
                return (
                  <tr
                    key={p.productId}
                    className="border-t border-border"
                    data-testid={`product-${p.productId}`}
                  >
                    <td className="px-3 py-2 break-words">{p.title}</td>
                    <td className="px-3 py-2">{STAGE_LABEL[p.stage]}</td>
                    <td className="px-3 py-2 text-right">{p.unitsSold}</td>
                    <td className="px-3 py-2 text-right">{formatCents(p.revenueCents)}</td>
                    <td className="px-3 py-2 text-right">{formatCents(p.adSpendCents)}</td>
                    <td
                      className={`px-3 py-2 ${
                        verdict.kind === 'below'
                          ? 'text-ok'
                          : verdict.kind === 'above'
                            ? 'text-attention'
                            : 'text-dim'
                      }`}
                    >
                      {verdict.text}
                    </td>
                  </tr>
                );
              })}
            </tbody>
          </table>
        </div>
      )}
    </section>
  );
}

function SystemCost({ d }: { d: DashboardResponse }) {
  if (d.systemCost.byProvider.length === 0) return null;
  return (
    <section aria-labelledby="custo-sistema" className="flex flex-col gap-2">
      <h2 id="custo-sistema" className="text-base font-medium">
        Custo do sistema por fornecedor
      </h2>
      <ul
        className={`${CARD} num flex flex-wrap gap-x-6 gap-y-1 text-sm`}
        data-testid="system-cost"
      >
        {d.systemCost.byProvider.map((r) => (
          <li key={r.provider}>
            {r.provider} {formatMicroUsd(r.micros)}
          </li>
        ))}
      </ul>
    </section>
  );
}
