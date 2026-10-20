'use client';

import {
  MACRO_STAGES,
  ProductFilter,
  type MacroStage,
  type PipelineSummary,
  type ProductSummary,
} from '@homefy/contracts';
import { AlertTriangle, CheckCircle2, Plus, Search } from 'lucide-react';
import Link from 'next/link';
import { useRouter, useSearchParams } from 'next/navigation';
import { useMemo, useState } from 'react';
import { formatDateTime } from '@/lib/format';
import { FILTER_LABEL, MACRO_LABEL } from '@/lib/pipeline';
import { cn } from '@/lib/cn';
import { selectIsStale, useJarvisStore } from '@/lib/store';
import { buttonVariants } from '../ui/button';
import { PageHead } from '../ui/page-head';
import { EmptyState, ErrorState, Skeleton, StaleBanner } from '../ui/states';
import { ProductCard } from './ProductCard';
import { useAllProducts, usePipelineSummary } from './queries';

/** Os botões de filtro, na ordem em que o dono os usa. `null` = todos. */
const CHIPS: readonly (ProductFilter | null)[] = [
  null,
  'no_html',
  'no_text',
  'draft',
  'no_cost',
  'no_supplier',
  'removed',
];

function countFor(chip: ProductFilter | null, summary: PipelineSummary | undefined): number | null {
  if (!summary) return null;
  switch (chip) {
    case null:
      return summary.total;
    case 'no_html':
      return summary.pending.noHtml;
    case 'no_text':
      return summary.pending.noText;
    case 'draft':
      return summary.pending.draft;
    case 'no_cost':
      return summary.pending.noCost;
    case 'no_supplier':
      return summary.pending.noSupplier;
    case 'removed':
      return summary.removed;
  }
}

const matches = (product: ProductSummary, needle: string): boolean =>
  product.title.toLowerCase().includes(needle) ||
  (product.handle ?? '').toLowerCase().includes(needle);

/** O Pipeline (§13.2): colunas por macroestágio, sem arrastar (quem move produtos é o sistema), com as pendências à vista. */
export function Pipeline() {
  const router = useRouter();
  const params = useSearchParams();
  const parsed = ProductFilter.safeParse(params.get('filter'));
  const filter = parsed.success ? parsed.data : null;
  const [search, setSearch] = useState('');
  const stale = useJarvisStore(selectIsStale);

  const summary = usePipelineSummary();
  const list = useAllProducts(filter);

  const needle = search.trim().toLowerCase();
  const columns = useMemo(() => {
    const by = Object.fromEntries(MACRO_STAGES.map((m) => [m, [] as ProductSummary[]])) as Record<
      MacroStage,
      ProductSummary[]
    >;
    for (const product of list.products) {
      if (needle === '' || matches(product, needle)) by[product.macroStage].push(product);
    }
    return by;
  }, [list.products, needle]);
  const shown = list.products.filter((p) => needle === '' || matches(p, needle)).length;

  const choose = (chip: ProductFilter | null): void => {
    router.replace(chip ? `/pipeline?filter=${chip}` : '/pipeline', { scroll: false });
  };

  return (
    <div className="mx-auto flex w-full max-w-[110rem] flex-col gap-4 p-4">
      {stale ? <StaleBanner /> : null}

      <PageHead
        eyebrow="Do envio à loja"
        title="Pipeline"
        description={<SyncLine summary={summary.data} />}
        actions={
          <Link
            href="/submit"
            data-testid="pipeline-new-product"
            className={buttonVariants({ variant: 'primary' })}
          >
            <Plus aria-hidden className="size-4" />
            Novo produto
          </Link>
        }
      />

      <div
        className="flex flex-wrap items-center gap-2"
        role="group"
        aria-label="Filtrar por pendência"
      >
        {CHIPS.map((chip) => {
          const count = countFor(chip, summary.data);
          const active = chip === filter;
          return (
            <button
              key={chip ?? 'all'}
              type="button"
              aria-pressed={active}
              data-testid={`chip-${chip ?? 'all'}`}
              onClick={() => choose(chip)}
              className={cn(
                'inline-flex h-8 items-center gap-1.5 rounded-(--radius-control) border px-3 text-sm pointer-coarse:h-11',
                active
                  ? 'border-transparent bg-accent-bg font-semibold text-accent'
                  : 'border-border bg-surface font-medium hover:bg-surface-2',
              )}
            >
              {chip ? FILTER_LABEL[chip] : 'Todos'}
              {count === null ? null : <span className="num">{count}</span>}
            </button>
          );
        })}
        <label className="relative ml-auto flex items-center">
          <span className="sr-only">Buscar produto</span>
          <Search aria-hidden className="pointer-events-none absolute left-2.5 size-4 text-dim" />
          <input
            type="search"
            value={search}
            onChange={(e) => setSearch(e.target.value)}
            placeholder="Buscar produto"
            data-testid="product-search"
            className="h-8 w-56 rounded-(--radius-control) border border-border bg-bg pr-3 pl-8 text-sm pointer-coarse:h-11"
          />
        </label>
      </div>

      {list.isPending ? (
        <div className="flex gap-3 overflow-hidden" data-testid="pipeline-loading">
          {MACRO_STAGES.slice(0, 4).map((m) => (
            <Skeleton key={m} className="h-64 w-64 shrink-0" />
          ))}
        </div>
      ) : list.isError ? (
        <ErrorState error={list.error} onRetry={() => void list.refetch()} />
      ) : list.loadingMore ? (
        <p role="status" className="text-sm text-dim">
          Carregando o restante do catálogo…
        </p>
      ) : list.products.length === 0 ? (
        <EmptyState title={filter ? 'Nenhum produto com esta pendência' : 'Nenhum produto ainda'}>
          {filter
            ? 'Tire o filtro para ver o catálogo inteiro.'
            : 'O catálogo é sincronizado com a Shopify quando o Alfred sobe. Se esta lista continua vazia, veja se a última sincronização falhou (aviso acima).'}
        </EmptyState>
      ) : (
        <>
          <p className="text-sm text-dim" aria-live="polite" data-testid="shown-count">
            {needle === ''
              ? `${shown} ${shown === 1 ? 'produto' : 'produtos'}`
              : `${shown} de ${list.products.length} produtos`}
          </p>
          <div
            role="region"
            aria-label="Quadro do pipeline"
            tabIndex={0}
            className="flex gap-3 overflow-x-auto pb-3"
          >
            {MACRO_STAGES.map((macro) => (
              <section
                key={macro}
                aria-labelledby={`column-${macro}`}
                data-testid={`column-${macro}`}
                className="flex w-64 shrink-0 flex-col gap-2"
              >
                <h2
                  id={`column-${macro}`}
                  className="flex items-center justify-between rounded-(--radius-control) bg-surface-2 px-3 py-2 text-sm font-medium"
                >
                  {MACRO_LABEL[macro]}
                  <span className="num text-dim" data-testid={`count-${macro}`}>
                    {columns[macro].length}
                  </span>
                </h2>
                <ul className="flex flex-col gap-2">
                  {columns[macro].map((product) => (
                    <li key={product.id}>
                      <ProductCard product={product} />
                    </li>
                  ))}
                </ul>
              </section>
            ))}
          </div>
        </>
      )}
    </div>
  );
}

/** O estado da última sincronização com a Shopify: ícone E texto. Uma falha aparece com o motivo. */
function SyncLine({ summary }: { summary: PipelineSummary | undefined }) {
  if (!summary) return <p className="text-sm text-dim">&nbsp;</p>;
  const sync = summary.lastSync;
  const base = `${summary.total} ${summary.total === 1 ? 'produto' : 'produtos'} · ${summary.pending.noHtml} sem HTML`;
  if (!sync) {
    return (
      <p data-testid="sync-status" className="text-sm text-dim">
        {base} · ainda não sincronizado com a Shopify
      </p>
    );
  }
  if (sync.status === 'failed') {
    return (
      <p
        data-testid="sync-status"
        data-status="failed"
        className="flex items-start gap-1.5 text-sm"
      >
        <AlertTriangle aria-hidden className="mt-0.5 size-4 shrink-0 text-attention" />
        <span>
          {base} · a última sincronização falhou ({formatDateTime(sync.startedAt)}):{' '}
          {sync.error ?? 'sem detalhe'}
        </span>
      </p>
    );
  }
  if (sync.status === 'running') {
    return (
      <p data-testid="sync-status" data-status="running" className="text-sm text-dim">
        {base} · sincronizando com a Shopify…
      </p>
    );
  }
  return (
    <p
      data-testid="sync-status"
      data-status="succeeded"
      className="flex items-center gap-1.5 text-sm text-dim"
    >
      <CheckCircle2 aria-hidden className="size-4 shrink-0 text-ok" />
      <span>
        {base} · sincronizado com a Shopify em {formatDateTime(sync.finishedAt ?? sync.startedAt)}
      </span>
    </p>
  );
}
