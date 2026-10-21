'use client';

import { Download, Film, X } from 'lucide-react';
import { useEffect, useId, useRef, useState } from 'react';
import { formatDateTime } from '@/lib/format';
import {
  formatBytes,
  videoDownloadUrl,
  videoWithoutFileText,
  type LibraryVideoItem,
} from '@/lib/library';
import { VideoPlayer } from '../creatives/VideoPlayer';
import { Button, buttonVariants } from '../ui/button';
import { AiPill, SimulatedPill, StatusPill } from './pills';

/**
 * A aba Vídeos: uma grade de cartões; abrir um cartão mostra o player (o proxy da Alfred, o mesmo dos Criativos) e o download
 * (`?download=1`, anexo `.mp4`). Vídeo sem arquivo não tem player nem botão e diz o porquê em uma linha.
 */
export function VideosPanel({ items }: { items: readonly LibraryVideoItem[] }) {
  const [selected, setSelected] = useState<string | null>(null);
  const current = items.find((item) => item.id === selected) ?? null;

  return (
    <>
      <ul
        data-testid="library-video-grid"
        className="grid grid-cols-[repeat(auto-fill,minmax(min(100%,15rem),1fr))] gap-3"
      >
        {items.map((item) => (
          <li key={item.id}>
            <button
              type="button"
              data-testid="library-video-card"
              aria-haspopup="dialog"
              onClick={() => setSelected(item.id)}
              className="flex h-full w-full flex-col gap-2 rounded-(--radius-card) border border-border bg-surface p-3 text-left text-sm shadow-card hover:bg-surface-2 pointer-coarse:min-h-11"
            >
              <span className="flex items-start gap-2">
                <Film aria-hidden className="mt-0.5 size-4 shrink-0 text-dim" />
                <span className="num min-w-0 font-medium break-all">{item.name}</span>
              </span>
              <span className="text-xs break-words text-dim">{item.productTitle}</span>
              <span className="flex flex-wrap gap-1.5">
                <StatusPill kind="video" status={item.status} />
                {item.aiGenerated ? <AiPill /> : null}
                {item.simulated ? <SimulatedPill /> : null}
              </span>
              <span className="num text-xs text-dim">
                {item.bytes === null ? 'Sem arquivo' : formatBytes(item.bytes)} ·{' '}
                {formatDateTime(item.createdAt)}
              </span>
            </button>
          </li>
        ))}
      </ul>
      {current ? (
        <VideoViewer key={current.id} item={current} onClose={() => setSelected(null)} />
      ) : null}
    </>
  );
}

function VideoViewer({ item, onClose }: { item: LibraryVideoItem; onClose: () => void }) {
  const dialog = useRef<HTMLDialogElement>(null);
  const titleId = useId();

  useEffect(() => {
    const element = dialog.current;
    if (element && !element.open) element.showModal();
  }, []);

  return (
    <dialog
      ref={dialog}
      data-testid="library-video-viewer"
      aria-labelledby={titleId}
      onClose={onClose}
      className="m-auto max-h-[94dvh] w-[min(96vw,32rem)] overflow-y-auto rounded-(--radius-card) border border-border bg-surface p-5 text-text shadow-card backdrop:bg-black/60"
    >
      <header className="mb-4 flex items-start justify-between gap-3">
        <div className="flex min-w-0 flex-col gap-2">
          <h2 id={titleId} className="num text-base font-semibold break-all">
            {item.name}
          </h2>
          <p className="text-xs break-words text-dim">{item.productTitle}</p>
          <div className="flex flex-wrap items-center gap-1.5">
            <StatusPill kind="video" status={item.status} />
            {item.aiGenerated ? <AiPill /> : null}
            {item.simulated ? <SimulatedPill /> : null}
          </div>
        </div>
        <Button
          size="sm"
          variant="ghost"
          aria-label="Fechar o vídeo"
          data-testid="library-video-close"
          onClick={() => dialog.current?.close()}
        >
          <X aria-hidden className="size-4" />
        </Button>
      </header>

      {item.hasMedia ? (
        <div className="flex flex-col items-center gap-3">
          <VideoPlayer creativeId={item.id} name={item.name} />
          <a
            href={videoDownloadUrl(item.id)}
            download
            data-testid="library-video-download"
            className={buttonVariants({ variant: 'secondary', size: 'sm' })}
          >
            <Download aria-hidden className="size-4" />
            Baixar .mp4
            {item.bytes === null ? null : (
              <span className="num font-normal text-dim"> ({formatBytes(item.bytes)})</span>
            )}
          </a>
        </div>
      ) : (
        <p
          data-testid="library-video-without-file"
          className="rounded-(--radius-card) border border-dashed border-border p-4 text-center text-sm text-dim"
        >
          {videoWithoutFileText(item.status)}
        </p>
      )}
    </dialog>
  );
}
