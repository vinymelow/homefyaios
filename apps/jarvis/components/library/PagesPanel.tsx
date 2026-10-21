'use client';

import { Check, Copy, Download } from 'lucide-react';
import { useEffect, useRef, useState } from 'react';
import { cn } from '@/lib/cn';
import { formatDateTime } from '@/lib/format';
import {
  copyText,
  formatBytes,
  groupByProduct,
  pageDownloadUrl,
  type CopyResult,
  type LibraryPageItem,
} from '@/lib/library';
import { PagePreview } from '../pipeline/PagePreview';
import { buttonVariants, Button } from '../ui/button';
import { ErrorState, Skeleton } from '../ui/states';
import { SimulatedPill, StatusPill } from './pills';
import { useLibraryPage } from './queries';

/**
 * A aba Páginas: cada versão do HTML do A4, por produto. Abrir uma versão mostra o PREVIEW (o `iframe sandbox=""` sem script de
 * sempre) ou o CÓDIGO (o HTML sanitizado como TEXTO). O HTML de uma página é dado não confiável (INV-004): nunca entra na tela como
 * marcação, só dentro do iframe isolado.
 */
export function PagesPanel({ items }: { items: readonly LibraryPageItem[] }) {
  const [selected, setSelected] = useState<string | null>(null);
  const current = items.find((item) => item.id === selected) ?? null;

  return (
    <div className="grid gap-5 lg:grid-cols-[20rem_minmax(0,1fr)]">
      <div data-testid="library-page-list" className="flex min-w-0 flex-col gap-4">
        {groupByProduct(items).map((group) => (
          <section
            key={group.productId}
            aria-label={group.productTitle}
            data-testid="library-product-group"
            className="flex flex-col gap-1.5"
          >
            <h2 className="text-sm font-medium break-words">{group.productTitle}</h2>
            <ul className="flex flex-col gap-1.5">
              {group.items.map((item) => (
                <PageRow
                  key={item.id}
                  item={item}
                  selected={item.id === selected}
                  onSelect={() => setSelected(item.id)}
                />
              ))}
            </ul>
          </section>
        ))}
      </div>
      <div className="min-w-0" data-testid="library-page-viewer">
        {current ? (
          <PageViewer key={current.id} item={current} />
        ) : (
          <p className="text-sm text-dim">Escolha uma versão para ver a página e o código.</p>
        )}
      </div>
    </div>
  );
}

function PageRow({
  item,
  selected,
  onSelect,
}: {
  item: LibraryPageItem;
  selected: boolean;
  onSelect: () => void;
}) {
  return (
    <li>
      <button
        type="button"
        data-testid="library-page-row"
        data-version={item.version}
        aria-pressed={selected}
        onClick={onSelect}
        className={cn(
          'flex w-full flex-col gap-1 rounded-(--radius-control) border px-3 py-2 text-left text-sm pointer-coarse:min-h-11',
          selected ? 'border-text bg-surface-2' : 'border-border hover:bg-surface-2',
        )}
      >
        <span className="flex flex-wrap items-center gap-2">
          <span className="num font-medium">Versão {item.version}</span>
          <StatusPill kind="page" status={item.status} />
          {item.simulated ? <SimulatedPill /> : null}
        </span>
        <span className="num text-xs text-dim">
          {formatDateTime(item.createdAt)} · {formatBytes(item.bytes)}
        </span>
      </button>
    </li>
  );
}

type View = 'preview' | 'code';

function PageViewer({ item }: { item: LibraryPageItem }) {
  const page = useLibraryPage(item.id);
  const [view, setView] = useState<View>('preview');
  const title = `${item.productTitle}, versão ${item.version}`;

  return (
    <div className="flex flex-col gap-3">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <h3 className="min-w-0 text-base font-medium break-words">
          {item.productTitle} <span className="num text-dim">v{item.version}</span>
        </h3>
        <a
          href={pageDownloadUrl(item.id)}
          download
          data-testid="library-page-download"
          className={buttonVariants({ variant: 'secondary', size: 'sm' })}
        >
          <Download aria-hidden className="size-4" />
          Baixar .html
        </a>
      </div>

      <div role="group" aria-label="Como ver a página" className="flex gap-1.5">
        {(
          [
            ['preview', 'Preview'],
            ['code', 'Código'],
          ] as const
        ).map(([key, label]) => (
          <button
            key={key}
            type="button"
            data-testid={`library-view-${key}`}
            aria-pressed={view === key}
            onClick={() => setView(key)}
            className={cn(
              'rounded-(--radius-control) border px-3 py-1 text-sm pointer-coarse:min-h-11',
              view === key
                ? 'border-text bg-surface-2 font-medium'
                : 'border-border text-dim hover:bg-surface-2',
            )}
          >
            {label}
          </button>
        ))}
      </div>

      {page.isPending ? (
        <Skeleton className="h-64 w-full" />
      ) : page.isError ? (
        <ErrorState error={page.error} onRetry={() => void page.refetch()} />
      ) : view === 'preview' ? (
        <PagePreview html={page.data.html} title={title} />
      ) : (
        <CodeView html={page.data.html} />
      )}
    </div>
  );
}

const COPY_NOTE: Record<CopyResult, string> = {
  copied: 'Código copiado.',
  selected: 'Não consegui copiar sozinho. O código está selecionado: use Ctrl+C.',
};

/** O HTML sanitizado como TEXTO (`<pre><code>`, sem realce de sintaxe), com rolagem própria e o botão Copiar. */
function CodeView({ html }: { html: string }) {
  const code = useRef<HTMLElement>(null);
  const [note, setNote] = useState<CopyResult | null>(null);

  useEffect(() => {
    if (note === null) return;
    const timer = setTimeout(() => setNote(null), 4000);
    return () => clearTimeout(timer);
  }, [note]);

  const select = () => {
    const element = code.current;
    const selection = window.getSelection();
    if (!element || !selection) return;
    const range = document.createRange();
    range.selectNodeContents(element);
    selection.removeAllRanges();
    selection.addRange(range);
  };

  return (
    <div className="flex flex-col gap-2">
      <div className="flex flex-wrap items-center gap-3">
        <Button
          size="sm"
          data-testid="library-copy"
          onClick={() => void copyText(html, select).then(setNote)}
        >
          {note === 'copied' ? (
            <Check aria-hidden className="size-4" />
          ) : (
            <Copy aria-hidden className="size-4" />
          )}
          Copiar
        </Button>
        <p role="status" data-testid="library-copy-note" className="text-xs text-dim">
          {note === null ? '' : COPY_NOTE[note]}
        </p>
      </div>
      <pre
        tabIndex={0}
        aria-label="Código HTML da página"
        data-testid="library-code"
        className="mono max-h-[32rem] overflow-auto rounded-(--radius-card) border border-border bg-surface-2 p-3 text-xs leading-relaxed"
      >
        <code ref={code}>{html}</code>
      </pre>
    </div>
  );
}
