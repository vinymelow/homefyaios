import { cn } from '@/lib/cn';

/** O número de pendências ao lado de um item da navegação. Zero não aparece (nada de "0" chamando a atenção). Quem anuncia é a região viva. */
export function NavCount({
  value,
  testId,
  className,
}: {
  value: number;
  testId: string;
  className?: string;
}) {
  if (value <= 0) return null;
  return (
    <span
      data-testid={testId}
      aria-hidden
      className={cn(
        'num rounded-(--radius-chip) bg-accent px-1.5 py-0.5 text-[11.5px] leading-none font-bold text-on-accent',
        className,
      )}
    >
      {value}
    </span>
  );
}
