'use client';

import { useMemo, useState } from 'react';
import { cn } from '@/lib/cn';
import { PREVIEW_WIDTHS, previewDocument, type PreviewWidth } from '@/lib/page-preview';

/**
 * A pré-visualização da página em 375, 768 e 1280 px (§12.4). O HTML já vem sanitizado pela Alfred e ainda assim roda num
 * `iframe sandbox=""` (sem scripts, formulários, popups nem acesso à origem). A pré-visualização é ESTRUTURAL: o tema real da
 * loja muda a aparência; aqui se confere a ordem, os títulos, as listas e os textos que o cliente vai ler.
 */
export function PagePreview({ html, title }: { html: string; title: string }) {
  const [width, setWidth] = useState<PreviewWidth>(375);
  const srcDoc = useMemo(() => previewDocument(html), [html]);

  return (
    <div className="flex flex-col gap-2">
      <div role="group" aria-label="Largura da pré-visualização" className="flex gap-1.5">
        {PREVIEW_WIDTHS.map((option) => (
          <button
            key={option}
            type="button"
            data-testid={`preview-width-${option}`}
            aria-pressed={width === option}
            onClick={() => setWidth(option)}
            className={cn(
              'num rounded-(--radius-control) border px-3 py-1 text-xs pointer-coarse:min-h-11',
              width === option
                ? 'border-text bg-surface-2 font-medium'
                : 'border-border text-dim hover:bg-surface-2',
            )}
          >
            {option} px
          </button>
        ))}
      </div>
      <div className="overflow-x-auto rounded-(--radius-card) border border-border bg-surface shadow-card p-2">
        <iframe
          title={title}
          sandbox=""
          srcDoc={srcDoc}
          data-testid="page-preview"
          data-width={width}
          style={{ width: `${width}px`, height: '640px' }}
          className="mx-auto block max-w-none rounded-(--radius-control) border border-border bg-white"
        />
      </div>
      <p className="text-xs text-dim">
        Pré-visualização estrutural, sem scripts nem imagens externas: o tema da loja muda a
        aparência.
      </p>
    </div>
  );
}
