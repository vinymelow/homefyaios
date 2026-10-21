/**
 * Os departamentos das Decisões (§13.3, ADR-042): os nove do Painel Homefy, com o mesmo nome, o mesmo ícone e a mesma frase.
 * O departamento é SÓ apresentação: sai do tipo da ação do cartão e serve para o dono achar o que procura. Quem decide o que
 * continua sendo a política da Alfred (INV-002); nenhum contrato muda. Um teste confere os nomes contra `docs/painel/pipeline.json`.
 */
import {
  BookOpen,
  Box,
  ChartLine,
  CircleDollarSign,
  Inbox,
  Bell,
  PenLine,
  Search,
  ShieldCheck,
  Sparkles,
  type LucideIcon,
} from 'lucide-react';

export type DepartmentId =
  | 'produtos'
  | 'concorrentes'
  | 'copy'
  | 'paginas'
  | 'criativos'
  | 'anuncios'
  | 'performance'
  | 'canais'
  | 'plataforma';

export interface Department<Id extends string = DepartmentId> {
  id: Id;
  name: string;
  /** O que o departamento faz, numa frase. */
  short: string;
  icon: LucideIcon;
}

/** Na ordem do Painel: o caminho do produto, de Produtos a Plataforma e regras. */
export const DEPARTMENTS: readonly Department[] = [
  { id: 'produtos', name: 'Produtos', short: 'Garimpo e análise de produtos', icon: Box },
  {
    id: 'concorrentes',
    name: 'Concorrentes',
    short: 'Links e páginas de quem já vende',
    icon: Search,
  },
  { id: 'copy', name: 'Copy e ativos', short: 'Texto, imagens e vídeos da página', icon: PenLine },
  {
    id: 'paginas',
    name: 'Páginas e loja',
    short: 'Página de venda, home e catálogo',
    icon: BookOpen,
  },
  { id: 'criativos', name: 'Criativos', short: 'Vídeos UGC por ângulo', icon: Sparkles },
  { id: 'anuncios', name: 'Anúncios', short: 'Campanhas e orçamento', icon: CircleDollarSign },
  {
    id: 'performance',
    name: 'Testes e escala',
    short: 'Parar o que falha, escalar o que vende',
    icon: ChartLine,
  },
  { id: 'canais', name: 'Canais e voz', short: 'Alfred, Jarvis, WhatsApp e voz', icon: Bell },
  {
    id: 'plataforma',
    name: 'Plataforma e regras',
    short: 'Marcos, conhecimento e governança',
    icon: ShieldCheck,
  },
];

/** Para o tipo de ação que a tabela ainda não conhece: o cartão aparece mesmo assim, nunca some por falta de departamento. */
export const OTHER_DEPARTMENT: Department<'outras'> = {
  id: 'outras',
  name: 'Outras decisões',
  short: 'Ações que o Jarvis ainda não agrupa',
  icon: Inbox,
};

export type AnyDepartment = Department | Department<'outras'>;

/**
 * Do tipo da ação ao departamento. Primeiro o nome exato, depois o prefixo da família. Só entram nomes que a Especificação e as
 * políticas já usam (`shopify.*`, `video.*`, `ads.*`); a tabela cresce com os marcos, e o que não está nela cai em "Outras".
 */
const BY_ACTION: Readonly<Record<string, DepartmentId>> = {
  // Parar e mexer no orçamento é o A8 e o E2 (Testes e escala); criar a campanha é o A7 (Anúncios).
  'ads.pause': 'performance',
  'ads.budget_change': 'performance',
};
const BY_PREFIX: readonly (readonly [prefix: string, id: DepartmentId])[] = [
  ['shopify.', 'paginas'],
  ['video.', 'criativos'],
  ['creatives.', 'criativos'],
  ['research.', 'concorrentes'],
  ['ads.', 'anuncios'],
];

export function departmentOf(actionType: string): AnyDepartment {
  const id =
    BY_ACTION[actionType] ?? BY_PREFIX.find(([prefix]) => actionType.startsWith(prefix))?.[1];
  return DEPARTMENTS.find((department) => department.id === id) ?? OTHER_DEPARTMENT;
}

export interface DepartmentGroup<Item> {
  department: AnyDepartment;
  items: Item[];
}

/**
 * Agrupa por departamento, sempre na ordem do Painel (com "Outras" por último) e SÓ os que têm cartão. Dentro de cada grupo
 * vale a ordem em que os itens chegaram (o prazo que vence primeiro, que é a do servidor).
 */
export function groupByDepartment<Item>(
  items: readonly Item[],
  actionTypeOf: (item: Item) => string,
): DepartmentGroup<Item>[] {
  const order: AnyDepartment[] = [...DEPARTMENTS, OTHER_DEPARTMENT];
  const groups = new Map<string, DepartmentGroup<Item>>(
    order.map((department) => [department.id, { department, items: [] }]),
  );
  for (const item of items) groups.get(departmentOf(actionTypeOf(item)).id)?.items.push(item);
  return [...groups.values()].filter((group) => group.items.length > 0);
}
