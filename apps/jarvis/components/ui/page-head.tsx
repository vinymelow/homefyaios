import type { ReactNode } from 'react';

/**
 * O cabeçalho de página (ADR-042, visual da ADR-048): o título grande do iOS, uma etiqueta discreta acima e a frase que diz para que a tela serve.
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
        <p className="mb-1 text-[13px] font-semibold text-dim">{eyebrow}</p>
        <h1 className="text-[30px] leading-[1.12] font-bold tracking-[-0.025em] sm:text-[34px]">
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
