import type { ReactNode } from 'react';
import { cn } from '@/lib/cn';
import { LEVEL_LABEL, type Level } from '@/lib/killswitch';
import type { HudState } from '@homefy/ui-tokens';

/**
 * O anel do HUD (§12.4, §13.1): mostra a severidade mais alta presente. É o FALLBACK em SVG/CSS, que funciona sem
 * WebGL e com bateria baixa; o anel 3D (React Three Fiber) entra como melhoria carregada sob demanda, sem mudar esta
 * interface. Estado nunca é só cor: o centro traz texto, e o alerta traz o nível escrito. Com movimento reduzido o
 * anel não gira nem pulsa, só muda de cor (regras em globals.css).
 */
export interface HudCoreProps {
  state: HudState;
  /** Nível do kill switch (0 a 3); o alerta o escreve no centro. */
  level?: Level;
  /** Tarefas de agente em andamento. */
  workingCount?: number;
  /** O anel 3D (uma camada por cima do SVG). Enquanto não está `ringReady`, o SVG segue à vista. */
  ring?: ReactNode;
  /** O anel 3D já está desenhando: o SVG sai. O texto, o nome acessível e o estado seguem os mesmos. */
  ringReady?: boolean;
  /** Texto do centro quando o do estado não diz o que está acontecendo (a voz "pensando"). */
  center?: { title: string; subtitle: string } | undefined;
  className?: string;
}

const STROKE: Record<HudState, string> = {
  idle: 'stroke-idle',
  working: 'stroke-working',
  listening: 'stroke-idle',
  speaking: 'stroke-speaking',
  alert: 'stroke-attention',
};

const ANIMATION: Record<HudState, string> = {
  idle: '',
  working: 'ring-working',
  listening: '',
  speaking: '',
  alert: 'ring-alert',
};

function centerOf({ state, level = 0, workingCount = 0, center }: HudCoreProps): {
  title: string;
  subtitle: string;
} {
  if (center) return center;
  switch (state) {
    case 'alert':
      return { title: `NÍVEL ${level}`, subtitle: LEVEL_LABEL[level] };
    case 'working':
      return {
        title: String(workingCount),
        subtitle: workingCount === 1 ? 'tarefa em andamento' : 'tarefas em andamento',
      };
    case 'listening':
      return { title: 'OUVINDO', subtitle: 'fale agora' };
    case 'speaking':
      return { title: 'FALANDO', subtitle: 'Jarvis' };
    case 'idle':
      return { title: 'EM REPOUSO', subtitle: 'tudo certo' };
  }
}

export function HudCore(props: HudCoreProps) {
  const { state, className, ring, ringReady = false } = props;
  const { title, subtitle } = centerOf(props);
  return (
    <div
      role="img"
      aria-label={`Estado do sistema: ${title.toLowerCase()}, ${subtitle}`}
      data-state={state}
      data-ring={ringReady ? '3d' : 'svg'}
      className={cn('relative mx-auto aspect-square w-full max-w-64', className)}
    >
      <svg
        viewBox="0 0 200 200"
        aria-hidden
        className={cn('absolute inset-0 size-full', ringReady && 'hidden')}
      >
        <circle cx="100" cy="100" r="88" fill="none" strokeWidth="2" className="stroke-border" />
        <circle
          cx="100"
          cy="100"
          r="88"
          fill="none"
          strokeWidth="6"
          strokeLinecap="round"
          strokeDasharray="420 133"
          className={cn(
            'origin-center transition-[stroke] duration-(--motion-ring)',
            STROKE[state],
            ANIMATION[state],
          )}
        />
        <circle cx="100" cy="100" r="70" fill="none" strokeWidth="1" className="stroke-border" />
      </svg>
      {ring}
      <div className="absolute inset-0 flex flex-col items-center justify-center gap-1 px-10 text-center">
        <span className="num text-xl font-semibold tracking-wider">{title}</span>
        <span className="text-sm text-dim">{subtitle}</span>
      </div>
    </div>
  );
}
