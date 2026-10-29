/**
 * A navegação do Jarvis (§12.1, ADR-042): os grupos da barra lateral, o que vai à barra inferior do celular e as telas que o
 * roteiro já nomeia e ainda não existem. Uma lista só serve à barra lateral e à barra inferior, então as duas nunca divergem.
 */
import {
  Bot,
  Clapperboard,
  Columns3,
  Gauge,
  Library,
  ListChecks,
  Mail,
  Megaphone,
  Plug,
  PackageSearch,
  Settings,
  ShieldCheck,
  Telescope,
  type LucideIcon,
} from 'lucide-react';

export type NavId =
  | 'nucleo'
  | 'decisions'
  | 'pipeline'
  | 'discovery'
  | 'creatives'
  | 'ads'
  | 'email'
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
  id: 'operacao' | 'sistema';
  label: string;
  items: readonly NavItem[];
}

/** As telas que existem. A ordem é a do Painel: o que o dono mais consulta vem primeiro. */
export const NAV_GROUPS: readonly NavGroup[] = [
  {
    id: 'operacao',
    label: 'Operação',
    items: [
      { id: 'nucleo', href: '/', label: 'Núcleo', icon: Gauge },
      { id: 'decisions', href: '/decisions', label: 'Decisões', icon: ListChecks },
      { id: 'pipeline', href: '/pipeline', label: 'Pipeline', icon: Columns3 },
      { id: 'discovery', href: '/descoberta', label: 'Descoberta', icon: Telescope },
      { id: 'creatives', href: '/creatives', label: 'Criativos', icon: Clapperboard },
      { id: 'ads', href: '/anuncios', label: 'Anúncios', icon: Megaphone },
      { id: 'email', href: '/email', label: 'E-mail', icon: Mail },
      { id: 'library', href: '/biblioteca', label: 'Biblioteca', icon: Library },
    ],
  },
  {
    id: 'sistema',
    label: 'Sistema',
    items: [
      // M11 (ADR-049 §6): a ficha de cada agente, pedir mudança, criar e desativar.
      { id: 'agents', href: '/agentes', label: 'Agentes', icon: Bot },
      { id: 'connections', href: '/conexoes', label: 'Conexões', icon: Plug },
      { id: 'settings', href: '/settings', label: 'Configurações', icon: Settings },
    ],
  },
];

/** Os quatro atalhos da barra inferior do celular; o resto fica na folha "Mais". */
export const TAB_BAR: readonly NavId[] = ['nucleo', 'decisions', 'pipeline', 'creatives'];

export const NAV_ITEMS: readonly NavItem[] = NAV_GROUPS.flatMap((group) => group.items);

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

/** O Núcleo só está ativo na raiz; as demais telas, no caminho delas e nos de dentro. */
export const isActive = (href: string, pathname: string): boolean =>
  href === '/' ? pathname === '/' : pathname === href || pathname.startsWith(`${href}/`);

/** O nome da tela no caminho "Homefy / Decisões" da barra de cima. */
export function sectionTitle(pathname: string): string {
  const item = NAV_ITEMS.find((candidate) => isActive(candidate.href, pathname));
  if (item) return item.label;
  return pathname.startsWith('/submit') ? 'Novo produto' : 'Jarvis';
}
