import type { CreativeCheck, CreativeStatus } from '@homefy/contracts';
import {
  Ban,
  CheckCircle2,
  CircleAlert,
  CircleDashed,
  Eye,
  Film,
  FlaskConical,
  Hourglass,
  Loader2,
  MinusCircle,
  ScanSearch,
  ShieldAlert,
  ShieldCheck,
  ShieldX,
  XCircle,
  type LucideIcon,
} from 'lucide-react';
import {
  AUDIT_VERDICT_LABEL,
  checksSummary,
  CREATIVE_STATUS_LABEL,
  CREATIVE_STATUS_SHORT,
} from '@/lib/creatives';
import { cn } from '@/lib/cn';

/** Estado com ícone E texto, nunca só cor (§12.4). A cor reforça; o ícone e a palavra dizem. */
const PILL =
  'inline-flex items-center gap-1 rounded-(--radius-control) border border-border bg-surface-2 px-1.5 py-0.5 text-xs';

const STATUS: Record<CreativeStatus, { icon: LucideIcon; className: string; spin?: boolean }> = {
  planned: { icon: CircleDashed, className: 'text-dim' },
  requested: { icon: Hourglass, className: 'text-working' },
  generating: { icon: Loader2, className: 'text-working', spin: true },
  generated: { icon: Film, className: 'text-working' },
  checked: { icon: ScanSearch, className: 'text-working' },
  in_review: { icon: Eye, className: 'text-idle' },
  approved: { icon: CheckCircle2, className: 'text-ok' },
  rejected: { icon: XCircle, className: 'text-attention' },
  failed: { icon: CircleAlert, className: 'text-attention' },
  denied: { icon: Ban, className: 'text-attention' },
  cancelled: { icon: MinusCircle, className: 'text-dim' },
};

export function CreativeStatusBadge({
  status,
  short = false,
}: {
  status: CreativeStatus;
  /** Uma palavra só (a célula da matriz); o texto completo vai no título. */
  short?: boolean;
}) {
  const { icon: Icon, className, spin } = STATUS[status];
  return (
    <span
      data-testid="creative-status"
      data-status={status}
      title={CREATIVE_STATUS_LABEL[status]}
      className={PILL}
    >
      <Icon
        aria-hidden
        className={cn('size-3.5', className, spin && 'animate-spin motion-reduce:animate-none')}
      />
      {short ? CREATIVE_STATUS_SHORT[status] : CREATIVE_STATUS_LABEL[status]}
    </span>
  );
}

/** O vídeo é do provedor falso: nenhuma tela diz que é de verdade (ADR-041 ponto 13; INV-013). */
export function SimulatedBadge() {
  return (
    <span
      data-testid="simulated-badge"
      title="Vídeo do provedor falso de testes: não é um vídeo de verdade e nada foi cobrado."
      className={PILL}
    >
      <FlaskConical aria-hidden className="size-3.5 text-working" />
      Simulado
    </span>
  );
}

/** O resultado das checagens automáticas, numa frase curta: o que reprovou pesa mais do que o que passou. */
export function ChecksBadge({ checks }: { checks: readonly CreativeCheck[] }) {
  if (checks.length === 0) return null;
  const { pass, fail, unknown, total } = checksSummary(checks);
  const [Icon, className, text] =
    fail > 0
      ? ([
          ShieldX,
          'text-attention',
          `${fail} ${fail === 1 ? 'reprovou' : 'reprovaram'} nas checagens`,
        ] as const)
      : unknown > 0
        ? ([
            ShieldAlert,
            'text-working',
            `${unknown} sem verificar (${pass}/${total} passaram)`,
          ] as const)
        : ([ShieldCheck, 'text-ok', `Checagens ${pass}/${total}`] as const);
  return (
    <span data-testid="checks-badge" data-fail={fail} data-unknown={unknown} className={PILL}>
      <Icon aria-hidden className={cn('size-3.5', className)} />
      {text}
    </span>
  );
}

export function AuditBadge({
  verdict,
  issueCount,
}: {
  verdict: 'PASS' | 'REWORK' | 'BLOCK' | null;
  issueCount: number | null;
}) {
  if (verdict === null) return null;
  const [Icon, className] =
    verdict === 'PASS'
      ? ([ShieldCheck, 'text-ok'] as const)
      : verdict === 'REWORK'
        ? ([ShieldAlert, 'text-working'] as const)
        : ([ShieldX, 'text-attention'] as const);
  return (
    <span data-testid="audit-badge" data-verdict={verdict} className={PILL}>
      <Icon aria-hidden className={cn('size-3.5', className)} />
      {AUDIT_VERDICT_LABEL[verdict]}
      {issueCount !== null && issueCount > 0 ? ` (${issueCount})` : ''}
    </span>
  );
}
