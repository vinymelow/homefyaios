import { cn } from '@/lib/cn';

/** A marca da Homefy (o "h." do Painel) num quadrado escuro. Decorativa: o nome vem ao lado, em texto. */
export function BrandMark({ className }: { className?: string }) {
  return (
    <span
      aria-hidden
      className={cn(
        'grid size-9 shrink-0 place-items-center rounded-[11px] bg-text text-[17px] leading-none font-extrabold text-surface',
        className,
      )}
    >
      h.
    </span>
  );
}

/** A marca e o nome, no alto da barra lateral. Abaixo de 1024 px só a marca fica (a barra encolhe para os ícones). */
export function Brand() {
  return (
    <div className="flex items-center gap-3 px-1.5 max-lg:justify-center max-lg:px-0">
      <BrandMark />
      <div className="min-w-0 max-lg:sr-only">
        <p className="text-[15px] leading-tight font-bold tracking-[-0.03em]">Jarvis</p>
        <p className="mt-0.5 text-xs text-dim">Homefy AI OS</p>
      </div>
    </div>
  );
}
