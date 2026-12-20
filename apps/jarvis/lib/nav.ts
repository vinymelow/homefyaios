/**
 * A navegação do Jarvis (§12.1, ADR-042; M12: ADR-054 ponto 1): os grupos da barra lateral, o que vai à barra inferior do celular e as telas
 * que o roteiro já nomeia e ainda não existem. Uma lista só serve à barra lateral e à barra inferior, então as duas nunca divergem.
 *
 * Dois modos (`lib/layout.ts`): `voice` (padrão) tem **Jarvis** (a home: voz, transcrição, ao vivo), **System Control** (um bloco por
 * departamento) e **Ajustes** (o menu com Agentes, Conexões, Configurações, Biblioteca, Pipeline, Decisões e o Núcleo); as telas de hoje seguem
 * existindo como VISTAS abertas a partir do System Control ou por voz. `classic` é a barra antiga, a reserva durante o M12 (`JARVIS_LAYOUT=classic`).
 */
import {
  BarChart3,
  Bot,
  Clapperboard,
  Columns3,
  Gauge,
  LayoutGrid,
  Library,
  ListChecks,
  Mail,
  Megaphone,
  MessageCircle,
  Plug,
  PackageSearch,
  Settings,
  ShieldCheck,
  SlidersHorizontal,
  Sparkles,
  Telescope,
  type LucideIcon,
} from 'lucide-react';
import type { LayoutMode } from './layout';

export type NavId =
  | 'jarvis'
  | 'dashboard'
  | 'system_control'
  | 'ajustes'
  | 'nucleo'
  | 'decisions'
  | 'pipeline'
  | 'discovery'
  | 'creatives'
  | 'ads'
  | 'email'
  | 'social'
  | 'library'
  | 'agents'
  | 'connections'
  | 'settings';

export interface NavItem {
  id: NavId;
  href: string;
  label: string;
  icon: LucideIcon;
}

export interface NavGroup {
  id: 'app' | 'operacao' | 'sistema';
  label: string;
  items: readonly NavItem[];
}

const ITEM: Record<NavId, NavItem> = {
  jarvis: { id: 'jarvis', href: '/', label: 'Jarvis', icon: Sparkles },
  // ADR-069 (T-1532): vendas, margem de contribuição, anúncios e custo do sistema, ao vivo.
  dashboard: { id: 'dashboard', href: '/painel', label: 'Painel', icon: BarChart3 },
  system_control: {
    id: 'system_control',
    href: '/system-control',
    label: 'System Control',
    icon: LayoutGrid,
  },
  ajustes: { id: 'ajustes', href: '/ajustes', label: 'Ajustes', icon: SlidersHorizontal },
  nucleo: { id: 'nucleo', href: '/', label: 'Núcleo', icon: Gauge },
  decisions: { id: 'decisions', href: '/decisions', label: 'Decisões', icon: ListChecks },
  pipeline: { id: 'pipeline', href: '/pipeline', label: 'Pipeline', icon: Columns3 },
  discovery: { id: 'discovery', href: '/descoberta', label: 'Descoberta', icon: Telescope },
  creatives: { id: 'creatives', href: '/creatives', label: 'Criativos', icon: Clapperboard },
  ads: { id: 'ads', href: '/anuncios', label: 'Anúncios', icon: Megaphone },
  email: { id: 'email', href: '/email', label: 'E-mail', icon: Mail },
  // M15 (ADR-073): cada post ligado ao produto dele; quem comenta a palavra recebe o link no direct.
  social: { id: 'social', href: '/social', label: 'Social', icon: MessageCircle },
  library: { id: 'library', href: '/biblioteca', label: 'Biblioteca', icon: Library },
  // M11 (ADR-049 §6): a ficha de cada agente, pedir mudança, criar e desativar.
  agents: { id: 'agents', href: '/agentes', label: 'Agentes', icon: Bot },
  connections: { id: 'connections', href: '/conexoes', label: 'Conexões', icon: Plug },
  settings: { id: 'settings', href: '/settings', label: 'Configurações', icon: Settings },
};

/** A barra antiga (ADR-042), na ordem do Painel: o que o dono mais consulta vem primeiro. */
export const NAV_GROUPS: readonly NavGroup[] = [
  {
    id: 'operacao',
    label: 'Operação',
    items: [
      ITEM.nucleo,
      ITEM.dashboard,
      ITEM.decisions,
      ITEM.pipeline,
      ITEM.discovery,
      ITEM.creatives,
      ITEM.ads,
      ITEM.email,
      ITEM.social,
      ITEM.library,
    ],
  },
  { id: 'sistema', label: 'Sistema', items: [ITEM.agents, ITEM.connections, ITEM.settings] },
];

/** A barra do M12 (ADR-054): Jarvis, o Painel (ADR-069), System Control e o menu Ajustes. */
export const VOICE_NAV_GROUPS: readonly NavGroup[] = [
  {
    id: 'app',
    label: 'Jarvis',
    items: [ITEM.jarvis, ITEM.dashboard, ITEM.system_control, ITEM.ajustes],
  },
];

/**
 * O menu Ajustes (ADR-054 ponto 1): as telas de operação que saíram da barra. Nada é apagado: cada uma continua no seu caminho, e o Núcleo
 * antigo fica aqui como vista (`/nucleo`).
 */
export const AJUSTES_ITEMS: readonly NavItem[] = [
  ITEM.agents,
  ITEM.connections,
  ITEM.settings,
  ITEM.library,
  ITEM.pipeline,
  ITEM.decisions,
  { ...ITEM.nucleo, href: '/nucleo' },
  ITEM.discovery,
  ITEM.creatives,
  ITEM.ads,
  ITEM.email,
  ITEM.social,
];

export const navGroupsFor = (layout: LayoutMode): readonly NavGroup[] =>
  layout === 'classic' ? NAV_GROUPS : VOICE_NAV_GROUPS;

/** Os atalhos da barra inferior do celular: quatro na barra antiga (o resto na folha "Mais"); quatro no M12 (Jarvis, Painel, System Control, Ajustes). */
export const TAB_BAR: readonly NavId[] = ['nucleo', 'decisions', 'pipeline', 'creatives'];
export const VOICE_TAB_BAR: readonly NavId[] = ['jarvis', 'dashboard', 'system_control', 'ajustes'];
export const tabBarFor = (layout: LayoutMode): readonly NavId[] =>
  layout === 'classic' ? TAB_BAR : VOICE_TAB_BAR;

export const NAV_ITEMS: readonly NavItem[] = NAV_GROUPS.flatMap((group) => group.items);
/** Todas as telas que o modo conhece (as da barra e as do menu Ajustes): é o que nomeia o caminho na faixa de status. */
export const navItemsFor = (layout: LayoutMode): readonly NavItem[] =>
  layout === 'classic'
    ? NAV_ITEMS
    : [...VOICE_NAV_GROUPS.flatMap((group) => group.items), ...AJUSTES_ITEMS];

/**
 * O que o roteiro já nomeia e ainda não existe (§13.4 e §13.6; ROADMAP: Anúncios no M6, Governança no M7, Operações no M8).
 * Só entra tela com marco escrito: "Custos" fica de fora até um marco reivindicá-la. Não são links: o dono vê a forma final
 * sem clicar no vazio.
 */
export interface SoonItem {
  label: string;
  milestone: string;
  icon: LucideIcon;
}
export const SOON: readonly SoonItem[] = [
  { label: 'Governança', milestone: 'M7', icon: ShieldCheck },
  { label: 'Operações', milestone: 'M8', icon: PackageSearch },
];

/** A home só está ativa na raiz; as demais telas, no caminho delas e nos de dentro. */
export const isActive = (href: string, pathname: string): boolean =>
  href === '/' ? pathname === '/' : pathname === href || pathname.startsWith(`${href}/`);

/** O nome da tela no caminho "Homefy / Decisões" da barra de cima. */
export function sectionTitle(pathname: string, layout: LayoutMode = 'classic'): string {
  const item = navItemsFor(layout).find((candidate) => isActive(candidate.href, pathname));
  if (item) return item.label;
  return pathname.startsWith('/submit') ? 'Novo produto' : 'Jarvis';
}
