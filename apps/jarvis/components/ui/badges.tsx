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

/**
 * O selo de estado (ADR-042), como os chips do Painel: texto colorido sobre o fundo suave do próprio estado (4.5:1 nos dois
 * temas). Estado com ícone E texto, nunca só cor (§12.4): a cor reforça; o ícone e a palavra dizem.
 */
export type Tone = 'neutral' | 'info' | 'ok' | 'warn' | 'danger' | 'demo';

const TONE: Record<Tone, string> = {
  neutral: 'border-border bg-surface-2 text-dim',
  info: 'border-transparent bg-accent-bg text-accent',
  ok: 'border-transparent bg-ok-bg text-ok',
  warn: 'border-transparent bg-working-bg text-working',
  danger: 'border-transparent bg-attention-bg text-attention',
  demo: 'border-transparent bg-demo-bg text-demo',
};

export const pillClass = (tone: Tone = 'neutral'): string =>
  cn(
    'inline-flex items-center gap-1 rounded-(--radius-chip) border px-2.5 py-1 text-xs leading-tight font-semibold',
    TONE[tone],
  );

const RISK: Record<Risk, { icon: LucideIcon; tone: Tone }> = {
  low: { icon: ShieldCheck, tone: 'ok' },
  medium: { icon: ShieldAlert, tone: 'warn' },
  high: { icon: ShieldX, tone: 'danger' },
};

export function RiskBadge({ risk }: { risk: Risk }) {
  const { icon: Icon, tone } = RISK[risk];
  return (
    <span data-testid="risk-badge" data-risk={risk} className={pillClass(tone)}>
      <Icon aria-hidden className="size-3.5" />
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
  { icon: LucideIcon; label: string; tone: Tone; hint: string }
> = {
  FACT: {
    icon: BadgeCheck,
    label: 'Fato',
    tone: 'ok',
    hint: 'Confirmado: pode sustentar uma frase da página.',
  },
  INFERENCE: {
    icon: Lightbulb,
    label: 'Inferência',
    tone: 'warn',
    hint: 'Dedução do agente: confirme antes de usar na página.',
  },
  CLAIM: {
    icon: Quote,
    label: 'Afirmação',
    tone: 'warn',
    hint: 'Afirmação de terceiros (fornecedor ou concorrente): não prova nada sozinha.',
  },
  UNVERIFIED: {
    icon: CircleHelp,
    label: 'Não verificado',
    tone: 'neutral',
    hint: 'Ainda não foi conferido.',
  },
};

export function FactClassBadge({ value }: { value: FactClassView }) {
  const { icon: Icon, label, tone, hint } = FACT_CLASS[value];
  return (
    <span data-testid="fact-class" data-class={value} title={hint} className={pillClass(tone)}>
      <Icon aria-hidden className="size-3.5" />
      {label}
    </span>
  );
}
