import { clsx, type ClassValue } from 'clsx';
import { twMerge } from 'tailwind-merge';

/** Junta classes do Tailwind resolvendo conflitos (`cn('px-2', cond && 'px-4')` → `px-4`). */
export const cn = (...inputs: ClassValue[]): string => twMerge(clsx(inputs));
