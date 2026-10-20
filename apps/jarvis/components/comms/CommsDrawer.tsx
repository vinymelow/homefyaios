'use client';

import { MessagesSquare } from 'lucide-react';
import { lazy, Suspense, useId, useRef, useState } from 'react';
import { Button } from '../ui/button';
import { Skeleton } from '../ui/states';

// A lista só é baixada na primeira vez que o dono abre a gaveta: fora do orçamento de JavaScript da primeira carga (§12.5).
const MessagesPanel = lazy(() =>
  import('./MessagesPanel').then((module) => ({ default: module.MessagesPanel })),
);

/**
 * A gaveta de comunicação da casca (§12.1, §12.4): a conversa do dono com o Alfred no WhatsApp, lida de `GET /api/messages`. É só
 * leitura: o Jarvis nunca manda mensagem (INV-025). Abre como um painel à direita, num `<dialog>` modal (foco preso, Esc fecha), e só
 * busca a conversa enquanto está aberta.
 */
export function CommsDrawer() {
  const dialog = useRef<HTMLDialogElement>(null);
  const titleId = useId();
  const [open, setOpen] = useState(false);

  return (
    <>
      <Button
        data-testid="comms-trigger"
        className="max-lg:w-10 max-lg:px-0"
        aria-haspopup="dialog"
        onClick={() => {
          setOpen(true);
          dialog.current?.showModal();
        }}
      >
        <MessagesSquare aria-hidden className="size-4" />
        <span className="max-lg:sr-only">Conversa</span>
      </Button>

      <dialog
        ref={dialog}
        data-testid="comms-drawer"
        aria-labelledby={titleId}
        onClose={(event) => {
          // `close` chega no quadro seguinte (Chromium): se a gaveta já reabriu, o evento é do fechamento anterior.
          if (!event.currentTarget.open) setOpen(false);
        }}
        className="m-0 ml-auto h-dvh max-h-dvh w-[min(100vw,28rem)] overflow-y-auto border-l border-border bg-surface p-0 text-text backdrop:bg-black/60"
      >
        <div className="sticky top-0 z-10 flex items-center justify-between gap-3 border-b border-border bg-surface px-4 py-3">
          <h2 id={titleId} className="text-lg font-semibold">
            Conversa com o Alfred
          </h2>
          <Button size="sm" variant="ghost" onClick={() => dialog.current?.close()}>
            Fechar
          </Button>
        </div>
        {open ? (
          <Suspense
            fallback={
              <div className="space-y-3 p-4" aria-busy>
                <Skeleton className="h-12" />
                <Skeleton className="h-12" />
              </div>
            }
          >
            <MessagesPanel onNavigate={() => dialog.current?.close()} />
          </Suspense>
        ) : null}
      </dialog>
    </>
  );
}
