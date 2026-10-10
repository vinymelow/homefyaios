'use client';

import { Columns3, Gauge, Settings } from 'lucide-react';
import Link from 'next/link';
import { usePathname } from 'next/navigation';
import { cn } from '@/lib/cn';

/** Trilho de navegação. Só lista as telas que já existem; as demais entram com os marcos que as alimentam. */
const ITEMS = [
  { href: '/', label: 'Núcleo', icon: Gauge },
  { href: '/pipeline', label: 'Pipeline', icon: Columns3 },
  { href: '/settings', label: 'Configurações', icon: Settings },
] as const;

export function Nav() {
  const pathname = usePathname();
  return (
    <nav
      aria-label="Principal"
      className="flex gap-1 border-b border-border p-2 md:w-48 md:flex-col md:border-r md:border-b-0"
    >
      {ITEMS.map(({ href, label, icon: Icon }) => {
        const active = href === '/' ? pathname === '/' : pathname.startsWith(href);
        return (
          <Link
            key={href}
            href={href}
            aria-current={active ? 'page' : undefined}
            className={cn(
              'flex items-center gap-2 rounded-(--radius-control) px-3 py-2 text-sm hover:bg-surface-2 pointer-coarse:min-h-11',
              active && 'bg-surface-2 font-medium',
            )}
          >
            <Icon aria-hidden className="size-4" />
            {label}
          </Link>
        );
      })}
    </nav>
  );
}
