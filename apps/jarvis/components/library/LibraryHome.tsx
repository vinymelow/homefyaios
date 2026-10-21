'use client';

import type { LibraryItem, LibraryListResponse, LibraryType } from '@homefy/contracts';
import { useState } from 'react';
import { LIBRARY_EMPTY, LIBRARY_TABS, productsOf } from '@/lib/library';
import { PageHead } from '../ui/page-head';
import { EmptyState, ErrorState, Skeleton } from '../ui/states';
import { Tabs } from '../ui/tabs';
import { ImagesPanel } from './ImagesPanel';
import { PagesPanel } from './PagesPanel';
import { useLibrary } from './queries';
import { VideosPanel } from './VideosPanel';

type Counts = LibraryListResponse['counts'];

/**
 * A tela Biblioteca (M5b, T-530; ADR-046 ponto 7): tudo o que os agentes produziram, num lugar só e SÓ PARA LER. Três abas (Páginas,
 * Imagens, Vídeos) com a contagem de cada uma; cada aba busca a sua lista ao abrir. O filtro por produto age sobre a lista da aba.
 */
export function LibraryHome() {
  const [tab, setTab] = useState<LibraryType>('page');
  // As contagens vêm em toda resposta (sem o filtro de tipo): guardo as últimas para as abas não perderem o número ao trocar.
  const [counts, setCounts] = useState<Counts | null>(null);
  const list = useLibrary(tab);
  if (list.data && list.data.counts !== counts) setCounts(list.data.counts);

  const tabs = LIBRARY_TABS.map(({ key, label }) => ({
    key,
    label: counts ? `${label} (${counts[key]})` : label,
  }));

  return (
    <div className="mx-auto flex w-full max-w-5xl flex-col gap-5 p-4">
      <PageHead
        eyebrow="Ativos"
        title="Biblioteca"
        description="Tudo o que os agentes produziram: páginas, imagens e vídeos, com download."
      />
      <Tabs label="Tipo de ativo" tabs={tabs} active={tab} onChange={setTab}>
        {list.isPending ? (
          <div className="flex flex-col gap-3" data-testid="library-loading">
            <Skeleton className="h-16 w-full" />
            <Skeleton className="h-16 w-full" />
          </div>
        ) : list.isError ? (
          <ErrorState error={list.error} onRetry={() => void list.refetch()} />
        ) : (
          <Panel key={tab} type={tab} items={list.data.items} />
        )}
      </Tabs>
    </div>
  );
}

const ofKind = <K extends LibraryItem['kind']>(items: readonly LibraryItem[], kind: K) =>
  items.filter((item): item is Extract<LibraryItem, { kind: K }> => item.kind === kind);

function Panel({ type, items }: { type: LibraryType; items: readonly LibraryItem[] }) {
  const [product, setProduct] = useState('');
  const mine = items.filter((item) => item.kind === type);
  if (mine.length === 0) {
    const { title, detail } = LIBRARY_EMPTY[type];
    return (
      <div data-testid={`library-empty-${type}`}>
        <EmptyState title={title}>{detail}</EmptyState>
      </div>
    );
  }

  const products = productsOf(mine);
  // O produto escolhido pode sumir da lista relida: nesse caso volta a mostrar tudo.
  const chosen = products.some((candidate) => candidate.id === product) ? product : '';
  const shown = chosen === '' ? mine : mine.filter((item) => item.productId === chosen);

  return (
    <div className="flex flex-col gap-4">
      {products.length > 1 ? (
        <label className="flex flex-wrap items-center gap-2 text-sm">
          <span className="text-dim">Produto</span>
          <select
            data-testid="library-product-filter"
            value={chosen}
            onChange={(event) => setProduct(event.target.value)}
            className="min-w-0 max-w-full rounded-(--radius-control) border border-border bg-surface px-3 py-1.5 pointer-coarse:min-h-11"
          >
            <option value="">Todos os produtos</option>
            {products.map((candidate) => (
              <option key={candidate.id} value={candidate.id}>
                {candidate.title}
              </option>
            ))}
          </select>
        </label>
      ) : null}
      {type === 'page' ? <PagesPanel items={ofKind(shown, 'page')} /> : null}
      {type === 'image' ? <ImagesPanel items={ofKind(shown, 'image')} /> : null}
      {type === 'video' ? <VideosPanel items={ofKind(shown, 'video')} /> : null}
    </div>
  );
}
