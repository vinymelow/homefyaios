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
import { pillClass, type Tone } from '../ui/badges';

/** Estado com ícone E texto, nunca só cor (§12.4). A cor reforça; o ícone e a palavra dizem. */
const STATUS: Record<CreativeStatus, { icon: LucideIcon; tone: Tone; spin?: boolean }> = {
  planned: { icon: CircleDashed, tone: 'neutral' },
  requested: { icon: Hourglass, tone: 'warn' },
  generating: { icon: Loader2, tone: 'warn', spin: true },
  generated: { icon: Film, tone: 'warn' },
  checked: { icon: ScanSearch, tone: 'warn' },
  in_review: { icon: Eye, tone: 'info' },
  approved: { icon: CheckCircle2, tone: 'ok' },
  rejected: { icon: XCircle, tone: 'danger' },
  failed: { icon: CircleAlert, tone: 'danger' },
  denied: { icon: Ban, tone: 'danger' },
  cancelled: { icon: MinusCircle, tone: 'neutral' },
};

export function CreativeStatusBadge({
  status,
  short = false,
}: {
  status: CreativeStatus;
  /** Uma palavra só (a célula da matriz); o texto completo vai no título. */
  short?: boolean;
}) {
  const { icon: Icon, tone, spin } = STATUS[status];
  return (
    <span
      data-testid="creative-status"
      data-status={status}
      title={CREATIVE_STATUS_LABEL[status]}
      className={pillClass(tone)}
    >
      <Icon
        aria-hidden
        className={cn('size-3.5', spin && 'animate-spin motion-reduce:animate-none')}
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
      className={pillClass('demo')}
    >
      <FlaskConical aria-hidden className="size-3.5" />
      Simulado
    </span>
  );
}

/** O resultado das checagens automáticas, numa frase curta: o que reprovou pesa mais do que o que passou. */
export function ChecksBadge({ checks }: { checks: readonly CreativeCheck[] }) {
  if (checks.length === 0) return null;
  const { pass, fail, unknown, total } = checksSummary(checks);
  const [Icon, tone, text] =
    fail > 0
      ? ([
          ShieldX,
          'danger',
          `${fail} ${fail === 1 ? 'reprovou' : 'reprovaram'} nas checagens`,
        ] as const)
      : unknown > 0
        ? ([ShieldAlert, 'warn', `${unknown} sem verificar (${pass}/${total} passaram)`] as const)
        : ([ShieldCheck, 'ok', `Checagens ${pass}/${total}`] as const);
  return (
    <span
      data-testid="checks-badge"
      data-fail={fail}
      data-unknown={unknown}
      className={pillClass(tone)}
    >
      <Icon aria-hidden className="size-3.5" />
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
  const [Icon, tone] =
    verdict === 'PASS'
      ? ([ShieldCheck, 'ok'] as const)
      : verdict === 'REWORK'
        ? ([ShieldAlert, 'warn'] as const)
        : ([ShieldX, 'danger'] as const);
  return (
    <span data-testid="audit-badge" data-verdict={verdict} className={pillClass(tone)}>
      <Icon aria-hidden className="size-3.5" />
      {AUDIT_VERDICT_LABEL[verdict]}
      {issueCount !== null && issueCount > 0 ? ` (${issueCount})` : ''}
    </span>
  );
}
