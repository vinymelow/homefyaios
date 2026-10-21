import type { LibraryItem } from '@homefy/contracts';
import { FlaskConical, Sparkles } from 'lucide-react';
import { statusLabel } from '@/lib/library';
import { pillClass, type Tone } from '../ui/badges';

/** Feito em modo de teste (sem modelo nem provedor de verdade): nenhuma tela diz que é de verdade (INV-013). */
export function SimulatedPill() {
  return (
    <span
      data-testid="library-simulated"
      title="Feito em modo de teste: não é de verdade e nada foi cobrado."
      className={pillClass('demo')}
    >
      <FlaskConical aria-hidden className="size-3.5" />
      Simulado
    </span>
  );
}

export function AiPill() {
  return (
    <span data-testid="library-ai" className={pillClass('info')}>
      <Sparkles aria-hidden className="size-3.5" />
      Gerado por IA
    </span>
  );
}

const TONE: Record<string, Tone> = {
  approved: 'ok',
  published: 'ok',
  rejected: 'danger',
  failed: 'danger',
  denied: 'danger',
};

/** O estado em texto (a cor só reforça). O que a tela não conhece aparece como veio, sempre como texto. */
export function StatusPill({ kind, status }: { kind: LibraryItem['kind']; status: string }) {
  return (
    <span
      data-testid="library-status"
      data-status={status}
      className={pillClass(TONE[status] ?? 'neutral')}
    >
      {statusLabel(kind, status)}
    </span>
  );
}
