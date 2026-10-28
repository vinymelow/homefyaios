'use client';

import { Command } from 'lucide-react';
import { lazy, Suspense, useCallback, useEffect, useId, useRef, useState } from 'react';
import { Button } from '../ui/button';

// O corpo (a gramática dos comandos, o roteador) só é baixado na primeira vez que a paleta abre (§12.5).
const PaletteBody = lazy(() => import('./PaletteBody'));

/**
 * A paleta de comandos (§12.4): Ctrl+K ou Cmd+K em qualquer tela (e o botão "Comandos" para quem não tem teclado). Funciona só com
 * o teclado: o campo recebe o foco, as setas escolhem, Enter executa e Esc fecha. Abre num `<dialog>` modal.
 */
export function CommandPalette() {
  const dialog = useRef<HTMLDialogElement>(null);
  const titleId = useId();
  const [open, setOpen] = useState(false);
  // Cada abertura é uma paleta nova: o corpo remonta vazio mesmo quando o `close` da anterior ainda não chegou (abaixo).
  const [opening, setOpening] = useState(0);

  const show = useCallback(() => {
    setOpening((n) => n + 1);
    setOpen(true);
    if (!dialog.current?.hasAttribute('open')) dialog.current?.showModal();
  }, []);

  useEffect(() => {
    const onKey = (event: KeyboardEvent) => {
      if (event.key.toLowerCase() !== 'k') return;
      if (!(event.ctrlKey || event.metaKey) || event.altKey || event.shiftKey) return;
      event.preventDefault();
      if (dialog.current?.hasAttribute('open')) dialog.current.close();
      else show();
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [show]);

  return (
    <>
      <Button
        data-testid="palette-trigger"
        className="max-lg:w-10 max-lg:px-0"
        aria-haspopup="dialog"
        aria-keyshortcuts="Control+K Meta+K"
        onClick={show}
      >
        <Command aria-hidden className="size-4" />
        <span className="max-lg:sr-only">Comandos</span>
        <kbd className="num hidden text-xs opacity-70 md:inline">Ctrl K</kbd>
      </Button>

      <dialog
        ref={dialog}
        data-testid="palette-dialog"
        aria-labelledby={titleId}
        onClose={(event) => {
          // O Chromium entrega `close` no quadro seguinte: se a paleta já reabriu (Ctrl+K logo depois de um comando), o evento é do
          // fechamento anterior e desmontaria o corpo de uma paleta aberta.
          if (!event.currentTarget.open) setOpen(false);
        }}
        className="mx-auto mt-[12dvh] mb-auto w-[min(94vw,36rem)] overflow-hidden rounded-(--radius-card) border border-border bg-surface shadow-card p-0 text-text backdrop:bg-black/60"
      >
        <h2 id={titleId} className="sr-only">
          Comandos
        </h2>
        {open ? (
          <Suspense fallback={<p className="p-4 text-sm text-dim">Carregando…</p>}>
            <PaletteBody key={opening} onClose={() => dialog.current?.close()} />
          </Suspense>
        ) : null}
      </dialog>
    </>
  );
}
