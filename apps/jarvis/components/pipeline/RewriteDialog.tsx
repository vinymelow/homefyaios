'use client';

import type { ProductDetail } from '@homefy/contracts';
import { useEffect, useId, useRef } from 'react';
import { fieldsFromProduct } from '@/lib/submit-form';
import { SubmitProductForm } from '../product/SubmitProductForm';

/**
 * "Reescrever a página" (G-63): o formulário do produto novo, sem o nome e já preenchido com o que se sabe, num modal sobre o
 * detalhe do produto. O produto já está na loja; o dono informa o link do fornecedor (e custo, frete, mercado, notas) e o
 * Alfred refaz a página do começo. Nada vai para a loja sem a aprovação dele.
 */
export function RewriteDialog({
  product,
  onClose,
}: {
  product: ProductDetail;
  onClose: () => void;
}) {
  const dialog = useRef<HTMLDialogElement>(null);
  const titleId = useId();

  useEffect(() => {
    const element = dialog.current;
    if (element && !element.open) element.showModal();
  }, []);

  return (
    <dialog
      ref={dialog}
      data-testid="rewrite-dialog"
      aria-labelledby={titleId}
      onClose={onClose}
      className="m-auto max-h-[92dvh] w-[min(94vw,40rem)] overflow-y-auto rounded-(--radius-card) border border-border bg-surface shadow-card p-5 text-text backdrop:bg-black/60"
    >
      <h2 id={titleId} className="text-lg font-semibold">
        Reescrever a página
      </h2>
      <p data-testid="rewrite-product" className="mb-4 text-sm text-dim">
        {product.title}
      </p>
      <SubmitProductForm
        rewrite={{
          productId: product.id,
          title: product.title,
          initial: fieldsFromProduct(product),
        }}
        onDone={() => dialog.current?.close()}
      />
    </dialog>
  );
}
