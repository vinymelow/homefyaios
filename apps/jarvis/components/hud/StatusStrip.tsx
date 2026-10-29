'use client';

import { OverviewResponse } from '@homefy/contracts';
import { useQuery } from '@tanstack/react-query';
import { FlaskConical, Radio, ServerCog, Wifi, WifiOff } from 'lucide-react';
import { usePathname } from 'next/navigation';
import { apiGet } from '@/lib/api';
import type { ConnectionStatus } from '@/lib/event-stream';
import type { Level } from '@/lib/killswitch';
import { useLayout } from '@/lib/layout-context';
import { sectionTitle } from '@/lib/nav';
import { useJarvisStore } from '@/lib/store';
import { CommsDrawer } from '../comms/CommsDrawer';
import { CommandPalette } from '../palette/CommandPalette';
import { BrandMark } from '../shell/BrandMark';
import { VoiceButton } from '../voice/VoiceButton';
import { KillSwitchControl } from './KillSwitchControl';

/**
 * Faixa superior fixa (§12.4, ADR-042): o caminho da tela ("Homefy / Decisões"), ambiente, modo dos conectores, conexão em tempo
 * real, a paleta de comandos, a conversa com o Alfred, voz e kill switch. Cada estado tem ícone E texto (nunca só cor).
 * "Conectores falsos" fica sempre à vista (INV-013): é como o dono sabe que nada toca plataformas reais. No celular a marca
 * aparece aqui (a barra lateral não existe) e os botões ficam só com o ícone, menos o "Parar".
 */
const CONNECTION: Record<ConnectionStatus, { label: string; icon: typeof Wifi; tone: string }> = {
  connecting: { label: 'Conectando…', icon: Radio, tone: 'text-dim' },
  live: { label: 'Ao vivo', icon: Wifi, tone: 'text-ok' },
  reconnecting: { label: 'Reconectando…', icon: WifiOff, tone: 'text-working' },
  stale: { label: 'Dados atrasados', icon: WifiOff, tone: 'text-attention' },
};

const ENVIRONMENT = { local: 'Local', staging: 'Homologação', production: 'Produção' } as const;
const CONNECTORS = {
  fake: 'Conectores falsos',
  record: 'Gravando respostas reais',
  real: 'Conectores reais',
} as const;

export function StatusStrip() {
  const connection = useJarvisStore((s) => s.connection);
  const overview = useQuery({
    queryKey: ['overview'],
    queryFn: () => apiGet('/api/overview', OverviewResponse),
  });
  const link = CONNECTION[connection];
  const LinkIcon = link.icon;
  const data = overview.data;
  const section = sectionTitle(usePathname(), useLayout());

  return (
    <header
      data-testid="status-strip"
      className="sticky top-0 z-20 flex flex-wrap items-center gap-x-4 gap-y-2 border-b border-border glass px-4 pt-[calc(0.625rem+env(safe-area-inset-top,0px))] pb-2.5 sm:px-6"
    >
      <BrandMark className="size-8 text-[15px] sm:hidden" />
      <p className="text-[13px] text-dim">
        <span className="max-sm:hidden">
          Homefy
          <span aria-hidden className="px-1.5">
            /
          </span>
        </span>
        <strong className="font-semibold text-text">{section}</strong>
      </p>

      {/* No celular os selos descem para a segunda linha, inteiros: "Conectores falsos" nunca some (INV-013). */}
      <div className="flex flex-wrap items-center gap-x-4 gap-y-1 max-sm:order-last max-sm:basis-full">
        {data ? (
          <>
            <span data-testid="env-badge" className="flex items-center gap-1.5 text-xs text-dim">
              <ServerCog aria-hidden className="size-4" />
              {ENVIRONMENT[data.environment]}
            </span>
            <span
              data-testid="connectors-badge"
              data-mode={data.connectorsMode}
              className="flex items-center gap-1.5 text-xs text-dim"
            >
              <FlaskConical
                aria-hidden
                className={`size-4 ${data.connectorsMode === 'real' ? 'text-ok' : 'text-working'}`}
              />
              {CONNECTORS[data.connectorsMode]}
            </span>
          </>
        ) : overview.isError ? (
          <span data-testid="alfred-down" role="status" className="text-xs text-attention">
            A Alfred não responde
          </span>
        ) : null}

        <span
          data-testid="connection-badge"
          data-status={connection}
          className="flex items-center gap-1.5 text-xs text-dim"
        >
          <LinkIcon aria-hidden className={`size-4 ${link.tone}`} />
          {link.label}
        </span>
      </div>

      <div className="ml-auto flex items-center gap-2">
        <CommandPalette />
        <CommsDrawer />
        <VoiceButton />
        <KillSwitchControl level={data?.killswitch.level as Level | undefined} />
      </div>
    </header>
  );
}
