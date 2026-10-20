import type { ReactNode } from 'react';

/**
 * O cabeçalho de página do Painel (ADR-042): a etiqueta em azul, o título grande e a frase que diz para que a tela serve.
 * O título é o `<h1>` da tela; as ações (botões) ficam à direita e, no celular, descem para baixo.
 */
export function PageHead({
  eyebrow,
  title,
  description,
  actions,
}: {
  eyebrow: string;
  title: string;
  description?: ReactNode;
  actions?: ReactNode;
}) {
  return (
    <header className="flex flex-wrap items-start justify-between gap-4">
      <div className="min-w-0 flex-1 basis-80">
        <p className="mb-2 text-[11.5px] font-bold tracking-[0.12em] text-accent uppercase">
          {eyebrow}
        </p>
        <h1 className="text-2xl leading-[1.1] font-bold tracking-[-0.045em] sm:text-[28px]">
          {title}
        </h1>
        {description ? (
          <div className="mt-2 max-w-[70ch] text-sm text-dim">{description}</div>
        ) : null}
      </div>
      {actions ? <div className="flex flex-wrap items-center gap-2">{actions}</div> : null}
    </header>
  );
}
