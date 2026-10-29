/**
 * Os departamentos do Jarvis (§13.3, ADR-042; M12: ADR-054 ponto 2): os SETE que o dono nomeou (G-189), com nome, frase e ícone, e a vista
 * que cada um abre. A lista e o mapa tipo de ação → departamento vêm de `@homefy/contracts` (a mesma fonte da API e da voz): aqui só entram
 * o ícone e o caminho da vista. O departamento é SÓ apresentação: quem decide o que continua sendo a política da Alfred (INV-002).
 */
import {
  DEPARTMENT_IDS,
  DEPARTMENT_LABEL,
  departmentOf as departmentIdOf,
  departmentOfCard,
  type ApprovalCard,
  type DepartmentId,
} from '@homefy/contracts';
import {
  ChartLine,
  Clapperboard,
  FlaskConical,
  Images,
  Inbox,
  LayoutTemplate,
  Mail,
  Telescope,
  type LucideIcon,
} from 'lucide-react';

export type { DepartmentId };

export interface Department<Id extends string = DepartmentId> {
  id: Id;
  name: string;
  /** O que o departamento faz, numa frase. */
  short: string;
  icon: LucideIcon;
  /** A vista de hoje que o bloco abre (ADR-054 ponto 1: as telas continuam existindo como vistas). */
  href: string;
  /** O nome da vista, para o botão "Abrir". */
  view: string;
}

const PRESENTATION: Record<DepartmentId, { icon: LucideIcon; href: string; view: string }> = {
  research: { icon: Telescope, href: '/descoberta', view: 'Descoberta' },
  generate_1: { icon: Images, href: '/biblioteca', view: 'Biblioteca' },
  page_builder: { icon: LayoutTemplate, href: '/pipeline', view: 'Pipeline' },
  generate_2: { icon: Clapperboard, href: '/creatives', view: 'Criativos' },
  ads_test: { icon: FlaskConical, href: '/anuncios', view: 'Anúncios' },
  ads_scale: { icon: ChartLine, href: '/anuncios', view: 'Anúncios' },
  retention: { icon: Mail, href: '/email', view: 'E-mail' },
};

/** Na ordem do caminho do produto: do Research à Retention. */
export const DEPARTMENTS: readonly Department[] = DEPARTMENT_IDS.map((id) => ({
  id,
  name: DEPARTMENT_LABEL[id].name,
  short: DEPARTMENT_LABEL[id].short,
  ...PRESENTATION[id],
}));

/** Para o tipo de ação que a tabela ainda não conhece: o cartão aparece mesmo assim, nunca some por falta de departamento. */
export const OTHER_DEPARTMENT: Department<'outras'> = {
  id: 'outras',
  name: 'Outras decisões',
  short: 'Ações que o Jarvis ainda não agrupa',
  icon: Inbox,
  href: '/decisions',
  view: 'Decisões',
};

export type AnyDepartment = Department | Department<'outras'>;

const byId = (id: DepartmentId | null): AnyDepartment =>
  DEPARTMENTS.find((department) => department.id === id) ?? OTHER_DEPARTMENT;

/** Do tipo da ação ao departamento (o mapa dos contratos); o que ele não conhece cai em "Outras". */
export const departmentOf = (actionType: string): AnyDepartment => byId(departmentIdOf(actionType));

/** De um cartão ao departamento: o que o resumo gravou (os resultados terminais dizem o seu), senão o do tipo da ação. */
export const departmentOfCardView = (
  card: Pick<ApprovalCard, 'actionType'> & { summary?: { kind: string; department?: string } },
): AnyDepartment => byId(departmentOfCard(card));

export interface DepartmentGroup<Item> {
  department: AnyDepartment;
  items: Item[];
}

/**
 * Agrupa por departamento, sempre na ordem do caminho do produto (com "Outras" por último) e SÓ os que têm cartão. Dentro de cada grupo
 * vale a ordem em que os itens chegaram (o prazo que vence primeiro, que é a do servidor).
 */
export function groupByDepartment<Item>(
  items: readonly Item[],
  cardOf: (
    item: Item,
  ) => Pick<ApprovalCard, 'actionType'> & { summary?: { kind: string; department?: string } },
): DepartmentGroup<Item>[] {
  const order: AnyDepartment[] = [...DEPARTMENTS, OTHER_DEPARTMENT];
  const groups = new Map<string, DepartmentGroup<Item>>(
    order.map((department) => [department.id, { department, items: [] }]),
  );
  for (const item of items) groups.get(departmentOfCardView(cardOf(item)).id)?.items.push(item);
  return [...groups.values()].filter((group) => group.items.length > 0);
}
