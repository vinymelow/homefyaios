'use client';

import { useRouter } from 'next/navigation';
import { useEffect, useId, useRef } from 'react';
import { SubmitProductForm } from './SubmitProductForm';

/**
 * O "Novo produto" como modal sobre qualquer tela (§12.1: rota interceptada `@modal/(.)submit`). Fechar volta à tela de onde
 * se veio (`router.back()`); abrir `/submit` direto, ou recarregar, mostra a mesma tela inteira, sem modal.
 */
export function SubmitDialog() {
  const router = useRouter();
  const dialog = useRef<HTMLDialogElement>(null);
  const titleId = useId();

  useEffect(() => {
    const element = dialog.current;
    if (element && !element.open) element.showModal();
  }, []);

  return (
    <dialog
      ref={dialog}
      data-testid="submit-dialog"
      aria-labelledby={titleId}
      // Esc e o clique fora fecham o diálogo nativo; o evento `close` leva de volta à tela anterior.
      onClose={() => router.back()}
      className="m-auto max-h-[92dvh] w-[min(94vw,40rem)] overflow-y-auto rounded-(--radius-card) border border-border bg-surface shadow-card p-5 text-text backdrop:bg-black/60"
    >
      <h2 id={titleId} className="mb-4 text-lg font-semibold">
        Novo produto
      </h2>
      <SubmitProductForm onDone={() => dialog.current?.close()} />
    </dialog>
  );
}
