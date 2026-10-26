import { cva, type VariantProps } from 'class-variance-authority';
import type { ComponentProps } from 'react';
import { cn } from '@/lib/cn';

/**
 * Botão (estilo shadcn/ui, escrito à mão para não trazer dependência), com a cara dos botões do Painel (ADR-042). `primary`
 * é a cor de ação (`--accent`, texto `--on-accent`); `secondary` é o contorno sobre a superfície. `danger` usa `--attention`
 * como FUNDO: o texto (`--bg`) inverte junto com o tema e mantém o contraste (4.5:1 nos dois, §12.5). O ponteiro em cima muda a COR
 * (`--accent-hover`) ou o brilho, nunca a opacidade: a opacidade mistura o texto com o fundo da página e derruba o contraste.
 */
export const buttonVariants = cva(
  'inline-flex items-center justify-center gap-2 rounded-(--radius-control) border text-sm font-semibold transition-colors duration-(--motion-ui) disabled:pointer-events-none disabled:opacity-50',
  {
    variants: {
      variant: {
        primary: 'border-transparent bg-accent text-on-accent hover:bg-accent-hover',
        secondary: 'border-transparent bg-surface-2 text-text ring-1 ring-border hover:bg-border',
        danger: 'border-transparent bg-attention text-bg hover:brightness-95',
        ghost: 'border-transparent bg-transparent text-text hover:bg-surface-2',
      },
      // Em tela de toque (`pointer: coarse`) nenhum botão fica abaixo de 44 px de altura: o dedo precisa acertar.
      size: {
        sm: 'h-8 px-3 pointer-coarse:h-11',
        md: 'h-10 px-4 pointer-coarse:h-11',
        lg: 'h-12 px-6 text-base',
      },
    },
    defaultVariants: { variant: 'secondary', size: 'md' },
  },
);

export type ButtonProps = ComponentProps<'button'> & VariantProps<typeof buttonVariants>;

export function Button({ className, variant, size, type = 'button', ...props }: ButtonProps) {
  return (
    <button type={type} className={cn(buttonVariants({ variant, size }), className)} {...props} />
  );
}
