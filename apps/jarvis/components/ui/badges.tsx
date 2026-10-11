import type { FactClassView, Risk } from '@homefy/contracts';
import {
  BadgeCheck,
  CircleHelp,
  Lightbulb,
  Quote,
  ShieldAlert,
  ShieldCheck,
  ShieldX,
  type LucideIcon,
} from 'lucide-react';
import { RISK_LABEL } from '@/lib/decisions';
import { cn } from '@/lib/cn';

/** Estado com ícone E texto, nunca só cor (§12.4). A cor reforça; o ícone e a palavra dizem. */
const PILL =
  'inline-flex items-center gap-1 rounded-(--radius-control) border border-border bg-surface-2 px-1.5 py-0.5 text-xs';

const RISK_ICON: Record<Risk, { icon: LucideIcon; className: string }> = {
  low: { icon: ShieldCheck, className: 'text-ok' },
  medium: { icon: ShieldAlert, className: 'text-working' },
  high: { icon: ShieldX, className: 'text-attention' },
};

export function RiskBadge({ risk }: { risk: Risk }) {
  const { icon: Icon, className } = RISK_ICON[risk];
  return (
    <span data-testid="risk-badge" data-risk={risk} className={PILL}>
      <Icon aria-hidden className={cn('size-3.5', className)} />
      {RISK_LABEL[risk]}
    </span>
  );
}

/**
 * A classe de um fato (§5.2): `FACT` foi confirmado (por você ou por uma fonte forte); `INFERENCE` é dedução do agente;
 * `CLAIM` é o que o fornecedor ou um concorrente AFIRMA (não prova nada sozinho); `UNVERIFIED` ainda não foi conferido.
 */
const FACT_CLASS: Record<
  FactClassView,
  { icon: LucideIcon; label: string; className: string; hint: string }
> = {
  FACT: {
    icon: BadgeCheck,
    label: 'Fato',
    className: 'text-ok',
    hint: 'Confirmado: pode sustentar uma frase da página.',
  },
  INFERENCE: {
    icon: Lightbulb,
    label: 'Inferência',
    className: 'text-working',
    hint: 'Dedução do agente: confirme antes de usar na página.',
  },
  CLAIM: {
    icon: Quote,
    label: 'Afirmação',
    className: 'text-working',
    hint: 'Afirmação de terceiros (fornecedor ou concorrente): não prova nada sozinha.',
  },
  UNVERIFIED: {
    icon: CircleHelp,
    label: 'Não verificado',
    className: 'text-dim',
    hint: 'Ainda não foi conferido.',
  },
};

export function FactClassBadge({ value }: { value: FactClassView }) {
  const { icon: Icon, label, className, hint } = FACT_CLASS[value];
  return (
    <span data-testid="fact-class" data-class={value} title={hint} className={PILL}>
      <Icon aria-hidden className={cn('size-3.5', className)} />
      {label}
    </span>
  );
}
