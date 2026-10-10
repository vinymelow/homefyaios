import type { MacroStage, ProductStage } from '@homefy/contracts';
import {
  Archive,
  Clapperboard,
  FlaskConical,
  Globe,
  Inbox,
  OctagonX,
  PackageCheck,
  PenLine,
  TrendingUp,
  type LucideIcon,
} from 'lucide-react';
import { MACRO_LABEL, STAGE_LABEL } from '@/lib/pipeline';

/** Estado com ícone E texto, nunca só cor (§12.4). O ícone é o da coluna; o texto, o estágio exato. */
const ICON: Record<MacroStage, LucideIcon> = {
  ENTRY: Inbox,
  CREATION: PenLine,
  BLOCKED: OctagonX,
  READY: PackageCheck,
  PUBLISHED: Globe,
  CREATIVES: Clapperboard,
  TESTING: FlaskConical,
  SCALING: TrendingUp,
  CLOSED: Archive,
};

export function StageBadge({ stage, macro }: { stage: ProductStage; macro: MacroStage }) {
  const Icon = ICON[macro];
  return (
    <span
      data-testid="stage-badge"
      data-stage={stage}
      title={`Coluna: ${MACRO_LABEL[macro]}`}
      className="inline-flex items-center gap-1 text-xs text-dim"
    >
      <Icon aria-hidden className="size-3.5" />
      {STAGE_LABEL[stage]}
    </span>
  );
}
