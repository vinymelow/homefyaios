import Link from 'next/link';
import { AJUSTES_ITEMS } from '@/lib/nav';
import { PageHead } from '../ui/page-head';

/**
 * O menu Ajustes (M12; ADR-054 ponto 1): as telas de operação que saíram da barra (Agentes, Conexões, Configurações, Biblioteca, Pipeline,
 * Decisões, o Núcleo antigo e as outras vistas). Links grandes, um por linha: nada é apagado, só muda de lugar.
 */
export function AjustesMenu() {
  return (
    <div className="mx-auto flex w-full max-w-3xl flex-col gap-5 px-4 pt-5 sm:px-6 sm:pt-7">
      <PageHead
        eyebrow="Operação e sistema"
        title="Ajustes"
        description="As telas de operação. O dia a dia fica no Jarvis e no System Control."
      />
      <nav aria-label="Ajustes">
        <ul data-testid="ajustes-menu" className="grid gap-2 sm:grid-cols-2">
          {AJUSTES_ITEMS.map(({ id, href, label, icon: Icon }) => (
            <li key={id}>
              <Link
                href={href}
                data-testid={`ajustes-${id}`}
                className="flex min-h-14 items-center gap-3 rounded-(--radius-card) border border-border bg-surface px-4 text-[15px] font-medium shadow-card hover:bg-surface-2"
              >
                <Icon aria-hidden className="size-5 text-accent" strokeWidth={1.7} />
                {label}
              </Link>
            </li>
          ))}
        </ul>
      </nav>
    </div>
  );
}
