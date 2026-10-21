import { Download, ImageIcon } from 'lucide-react';
import { formatDateTime } from '@/lib/format';
import {
  ASSET_KIND_LABEL,
  assetDownloadUrl,
  assetUrl,
  formatBytes,
  PROVENANCE_LABEL,
  type LibraryImageItem,
} from '@/lib/library';
import { buttonVariants } from '../ui/button';
import { pillClass } from '../ui/badges';
import { SimulatedPill, StatusPill } from './pills';

const usd = (micros: number): string => `US$ ${(micros / 1_000_000).toFixed(2).replace('.', ',')}`;

/**
 * A aba Imagens: a grade com a miniatura (o proxy dos ativos da Alfred, a mesma origem; CSP `img-src 'self'`), a proveniência SEMPRE dita em
 * texto (o dono precisa saber o que é do fornecedor e o que é de IA) e o download do arquivo. O texto alternativo é dado do agente: aparece
 * como texto, nunca como marcação (INV-004).
 */
export function ImagesPanel({ items }: { items: readonly LibraryImageItem[] }) {
  return (
    <ul
      data-testid="library-image-grid"
      className="grid grid-cols-[repeat(auto-fill,minmax(min(100%,15rem),1fr))] gap-3"
    >
      {items.map((item) => (
        <li
          key={item.id}
          data-testid="library-image-card"
          data-provenance={item.provenance}
          className="flex flex-col gap-2 rounded-(--radius-card) border border-border bg-surface p-3 text-sm shadow-card"
        >
          <img
            data-testid="library-image-thumb"
            src={assetUrl(item.id)}
            alt={item.alt}
            width={item.width}
            height={item.height}
            loading="lazy"
            className="max-h-48 w-full rounded-(--radius-control) border border-border bg-surface-2 object-contain"
          />
          <span className="flex items-start gap-2">
            <ImageIcon aria-hidden className="mt-0.5 size-4 shrink-0 text-dim" />
            <span className="num min-w-0 font-medium break-all">{item.name}</span>
          </span>
          <span className="text-xs break-words text-dim">{item.productTitle}</span>
          <span className="flex flex-wrap gap-1.5">
            <span
              data-testid="library-provenance"
              className={pillClass(item.provenance === 'ai_generated' ? 'info' : 'neutral')}
            >
              {PROVENANCE_LABEL[item.provenance]}
            </span>
            <StatusPill kind="image" status={item.status} />
            {item.simulated ? <SimulatedPill /> : null}
          </span>
          <p data-testid="library-image-alt" className="text-xs break-words">
            <span className="text-dim">Texto alternativo: </span>
            {item.alt.trim() === '' ? 'não tem' : item.alt}
          </p>
          <span className="num text-xs text-dim">
            {ASSET_KIND_LABEL[item.assetKind]} · {item.width}×{item.height} · {item.mime} ·{' '}
            {formatBytes(item.bytes)}
            {item.costUsdMicros === null ? '' : ` · custou ${usd(item.costUsdMicros)}`} ·{' '}
            {formatDateTime(item.createdAt)}
          </span>
          <a
            data-testid="library-image-download"
            href={assetDownloadUrl(item.id)}
            className={buttonVariants({ variant: 'secondary', size: 'sm' })}
          >
            <Download aria-hidden className="size-4" />
            Baixar
          </a>
        </li>
      ))}
    </ul>
  );
}
