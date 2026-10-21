import { ImageIcon } from 'lucide-react';
import { formatDateTime } from '@/lib/format';
import { formatBytes, PROVENANCE_LABEL, type LibraryImageItem } from '@/lib/library';
import { pillClass } from '../ui/badges';
import { SimulatedPill, StatusPill } from './pills';

/**
 * A aba Imagens: a grade de metadados (nome, proveniência, texto alternativo, tamanho). Ainda sem miniatura: o proxy dos ativos
 * (`/api/library/assets/:id/media`) é do T-538, e até existir o `src` não entra aqui, para o navegador nunca pedir um endereço que
 * não existe. A proveniência é sempre dita em texto: o dono precisa saber o que é do fornecedor e o que é de IA.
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
            {item.mime} · {formatBytes(item.bytes)} · {formatDateTime(item.createdAt)}
          </span>
        </li>
      ))}
    </ul>
  );
}
