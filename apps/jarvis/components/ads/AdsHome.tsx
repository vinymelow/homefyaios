'use client';

import type { AdsAccountView, AdsProductRow } from '@homefy/contracts/ads';
import Link from 'next/link';
import {
  E1_STATE_LABEL,
  ageLabel,
  bpsLabel,
  cpaLabel,
  cpaVersusBreakeven,
  roasLabel,
} from '@/lib/ads';
import { formatCents } from '@/lib/format';
import { selectIsStale, useJarvisStore } from '@/lib/store';
import { PageHead } from '../ui/page-head';
import { pillClass, type Tone } from '../ui/badges';
import { EmptyState, ErrorState, Skeleton, StaleBanner } from '../ui/states';
import { ConcordanceReport } from './ConcordanceReport';
import { RetroCard } from './RetroCard';
import { useAdsOverview, useOpenShadow } from './queries';
import { ShadowCard } from './ShadowCard';

const STATE_TONE: Record<string, Tone> = {
  KILL: 'danger',
  FATIGUE: 'warn',
  PAUSED_STOCK: 'warn',
  SCALE: 'ok',
  SCALE_CANDIDATE: 'ok',
  LEARN: 'info',
  TEST: 'neutral',
};

/**
 * A tela Anúncios (M6, T-610; ADR-047 pontos 1 e 10): as contas com a defasagem do dado, o que o Alfred TERIA feito (modo sombra) com a
 * resposta do dono, o relatório de concordância e uma linha por produto. Só mostra e registra a opinião do dono: nada aqui liga, pausa
 * ou escala um anúncio.
 */
export function AdsHome() {
  const overview = useAdsOverview();
  const stale = useJarvisStore(selectIsStale);

  return (
    <div className="mx-auto flex w-full max-w-5xl flex-col gap-5 p-4">
      <PageHead
        eyebrow="Mídia paga"
        title="Anúncios"
        description="Em modo sombra: o Alfred mostra o que faria e você diz se concorda. Nada é ligado, pausado ou escalado sozinho."
      />
      {stale ? <StaleBanner /> : null}
      {overview.isPending ? (
        <div className="flex flex-col gap-3" data-testid="ads-loading">
          <Skeleton className="h-16 w-full" />
          <Skeleton className="h-32 w-full" />
        </div>
      ) : overview.isError ? (
        <ErrorState error={overview.error} onRetry={() => void overview.refetch()} />
      ) : (
        <>
          <RetroCard />
          <Accounts accounts={overview.data.accounts} />
          <ShadowOpen products={overview.data.products} />
          <ConcordanceReport />
          <Products products={overview.data.products} windowDays={overview.data.windowDays} />
        </>
      )}
    </div>
  );
}

function Accounts({ accounts }: { accounts: readonly AdsAccountView[] }) {
  if (accounts.length === 0) {
    return (
      <div data-testid="ads-no-account">
        <EmptyState title="Nenhuma conta de anúncios conectada">
          Falta o acesso à conta da Meta (pendência P1). Enquanto isso, nada é lido e nada é criado.
        </EmptyState>
      </div>
    );
  }
  return (
    <ul className="flex flex-col gap-2" data-testid="ads-accounts" aria-label="Contas de anúncios">
      {accounts.map((account) => (
        <li
          key={account.externalId}
          data-testid={`account-${account.externalId}`}
          data-stale={account.stale ? 'yes' : 'no'}
          className="flex flex-wrap items-center justify-between gap-2 rounded-(--radius-card) border border-border bg-surface px-4 py-3"
        >
          <div className="min-w-0">
            <p className="font-semibold break-words">{account.name}</p>
            <p className="num text-xs text-dim">
              {account.externalId} · {account.currency}
            </p>
          </div>
          <div className="flex flex-wrap items-center gap-2">
            {!account.ingestible ? (
              <span className={pillClass('warn')} data-testid="account-not-ingestible">
                Em {account.currency}: falta registrar a taxa para ler
              </span>
            ) : (
              <span data-testid="account-age" className="text-sm text-dim">
                Lida {ageLabel(account.metricsAgeMinutes)}
              </span>
            )}
            {account.ingestible && account.stale ? (
              <span className={pillClass('warn')} data-testid="account-stale">
                Dado velho: sem escala
              </span>
            ) : null}
          </div>
        </li>
      ))}
    </ul>
  );
}

function ShadowOpen({ products }: { products: readonly AdsProductRow[] }) {
  const open = useOpenShadow();
  if (open.isPending) return <Skeleton className="h-20 w-full" />;
  if (open.isError) return <ErrorState error={open.error} onRetry={() => void open.refetch()} />;
  const titles = new Map(products.map((p) => [p.productId, p.title]));
  return (
    <section aria-labelledby="sombra" data-testid="shadow-open" className="flex flex-col gap-3">
      <h2 id="sombra" className="text-base font-medium">
        O que o Alfred faria <span className="num text-dim">({open.data.items.length})</span>
      </h2>
      {open.data.items.length === 0 ? (
        <p className="text-sm text-dim" data-testid="shadow-empty">
          Nada a decidir agora. Quando uma regra dispararia, o registro aparece aqui para você
          responder.
        </p>
      ) : (
        <ul className="flex flex-col gap-3">
          {open.data.items.map((record) => (
            <ShadowCard
              key={record.id}
              record={record}
              {...(record.productId && titles.has(record.productId)
                ? { productTitle: titles.get(record.productId) as string }
                : {})}
            />
          ))}
        </ul>
      )}
    </section>
  );
}

function Products({
  products,
  windowDays,
}: {
  products: readonly AdsProductRow[];
  windowDays: number;
}) {
  return (
    <section aria-labelledby="produtos-anuncios" className="flex flex-col gap-3">
      <h2 id="produtos-anuncios" className="text-base font-medium">
        Produtos <span className="num text-dim">({products.length})</span>
      </h2>
      {products.length === 0 ? (
        <p className="text-sm text-dim" data-testid="ads-no-products">
          Nenhum produto tem anúncio ainda. Quando um plano de teste for aprovado, o rascunho
          pausado aparece aqui.
        </p>
      ) : (
        <ul className="flex flex-col gap-3">
          {products.map((row) => {
            const verdict = cpaVersusBreakeven(row.metrics, row.breakevenCpaCents);
            return (
              <li
                key={row.productId}
                data-testid={`ads-product-${row.productId}`}
                className="rounded-(--radius-card) border border-border bg-surface shadow-card"
              >
                <Link
                  href={`/anuncios/${row.productId}`}
                  className="flex flex-col gap-2 p-4 focus-visible:outline-2"
                >
                  <div className="flex flex-wrap items-start justify-between gap-2">
                    <h3 className="min-w-0 flex-1 basis-60 text-base font-semibold break-words">
                      {row.title}
                    </h3>
                    <div className="flex flex-wrap items-center gap-1.5">
                      {row.e1State ? (
                        <span
                          className={pillClass(STATE_TONE[row.e1State] ?? 'neutral')}
                          data-testid="ads-e1-state"
                        >
                          {E1_STATE_LABEL[row.e1State]}
                        </span>
                      ) : null}
                      {row.openShadow > 0 ? (
                        <span className={pillClass('warn')} data-testid="ads-open-shadow">
                          {row.openShadow} {row.openShadow === 1 ? 'registro' : 'registros'} a
                          responder
                        </span>
                      ) : null}
                    </div>
                  </div>
                  <p className="text-xs text-dim">
                    {row.campaigns} campanhas · {row.adsets} conjuntos · {row.ads} anúncios ·{' '}
                    {row.active} ativos · {row.paused} pausados
                  </p>
                  <dl className="grid grid-cols-2 gap-x-4 gap-y-1 text-sm sm:grid-cols-5">
                    <Metric
                      label={`Gasto (${windowDays} dias)`}
                      value={formatCents(row.metrics.spendCents)}
                      testId="metric-spend"
                    />
                    <Metric
                      label="Compras"
                      value={String(row.metrics.purchases)}
                      testId="metric-purchases"
                    />
                    <Metric
                      label="CPA"
                      value={cpaLabel(row.metrics.cpaCents)}
                      testId="metric-cpa"
                    />
                    <Metric
                      label="ROAS"
                      value={roasLabel(row.metrics.roasMilli)}
                      testId="metric-roas"
                    />
                    <Metric label="CTR" value={bpsLabel(row.metrics.ctrBps)} testId="metric-ctr" />
                  </dl>
                  <p className="text-sm" data-testid="ads-cpa-verdict" data-kind={verdict.kind}>
                    <span className="text-dim">
                      Equilíbrio{' '}
                      {row.breakevenCpaCents === null ? '—' : formatCents(row.breakevenCpaCents)}{' '}
                      ·{' '}
                    </span>
                    {verdict.text}
                  </p>
                  {row.metrics.lastDay ? (
                    <p className="text-xs text-dim">Último dia lido: {row.metrics.lastDay}</p>
                  ) : null}
                </Link>
              </li>
            );
          })}
        </ul>
      )}
    </section>
  );
}

function Metric({ label, value, testId }: { label: string; value: string; testId: string }) {
  return (
    <div className="flex flex-col">
      <dt className="text-xs text-dim">{label}</dt>
      <dd data-testid={testId} className="num font-semibold">
        {value}
      </dd>
    </div>
  );
}
