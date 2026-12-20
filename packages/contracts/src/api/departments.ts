/**
 * Os sete departamentos do System Control (M12; ADR-054 ponto 2; `GET /api/departments`, IMPLEMENTATION.md §13.7). O departamento é SÓ
 * apresentação: sai do tipo da ação do cartão (ADR-042) e serve para o dono achar, por área, os números e o que espera por ele. Nenhum
 * contrato de proposta muda por causa dele, e quem decide continua sendo a política da Alfred (INV-002).
 *
 * Os ids e os nomes são os que o dono deu em 29/10/2026 (G-189). Esta lista é a ÚNICA fonte: o Jarvis (barra, System Control, Decisões) e a
 * voz (`show_department`, `department_metrics`) a importam daqui, então os dois lados nunca divergem.
 */
import { z } from 'zod';
import { IsoDateTime } from '../primitives';
import { ApprovalCard } from './approvals';

export const DEPARTMENT_IDS = [
  'research',
  'generate_1',
  'page_builder',
  'generate_2',
  'ads_test',
  'ads_scale',
  'retention',
] as const;
export const DepartmentId = z.enum(DEPARTMENT_IDS);
export type DepartmentId = z.infer<typeof DepartmentId>;
export const isDepartmentId = (value: string): value is DepartmentId =>
  (DEPARTMENT_IDS as readonly string[]).includes(value);

/** O nome (pt-BR) e a frase de cada departamento, na ordem do caminho do produto. */
export const DEPARTMENT_LABEL: Record<DepartmentId, { name: string; short: string }> = {
  research: { name: 'Research', short: 'Garimpo, análise e concorrentes' },
  generate_1: { name: 'Generate 1', short: 'Copy e imagens da página' },
  page_builder: { name: 'Page Builder', short: 'Páginas montadas, auditadas e publicadas' },
  generate_2: { name: 'Generate 2', short: 'Vídeos e criativos de anúncio' },
  ads_test: { name: 'Ads teste', short: 'Testes de anúncio e rascunhos pausados' },
  ads_scale: { name: 'Ads escala', short: 'Escalar o que vende, parar o que falha' },
  retention: { name: 'Retention', short: 'E-mail, SMS e os fluxos do Klaviyo' },
};

/**
 * Do tipo da ação ao departamento. Primeiro o nome exato, depois o prefixo da família. Um tipo que o mapa não conhece cai em `null`
 * (o Jarvis mostra em "Outras decisões": o cartão nunca some por falta de departamento). Um teste confere que TODO tipo de ação dos
 * contratos de proposta cai em exatamente um departamento.
 */
const BY_ACTION: Readonly<Record<string, DepartmentId>> = {
  // Pausar e mexer no orçamento é o E1 e o A8 (escala); criar o rascunho pausado e ativar é o teste.
  'ads.pause': 'ads_scale',
  'ads.budget_change': 'ads_scale',
  'ads.create_paused': 'ads_test',
  'ads.activate': 'ads_test',
  // "Defina o corte do teste" (M12; ADR-055 §5): o cartão da regra teste→escala é do departamento de teste.
  'product.define_test_cutoff': 'ads_test',
  // As imagens da página são o Generate 1; a página em si (publicar, atualizar, reverter) é o Page Builder.
  'page.approve_assets': 'generate_1',
  'image.generate': 'generate_1',
  // Os resultados terminais do fluxo (ASK_OWNER, NEEDS_DATA, KIT_ONLY, THIN_FACTS) nascem no Research; o cartão diz de qual agente vieram,
  // e `departmentOfCard` prefere o departamento gravado no resumo (THIN_FACTS, do A3, é do Generate 1).
  'product.resolve_outcome': 'research',
  // O que um agente criado pela tela propõe e o que o Instrutor aprende são decisões sobre a OPERAÇÃO: ficam com a pesquisa, que é onde o dono olha primeiro.
  'agent.apply_revision': 'research',
  'agent.owner_decision': 'research',
};
const BY_PREFIX: readonly (readonly [prefix: string, id: DepartmentId])[] = [
  ['research.', 'research'],
  ['shopify.', 'page_builder'],
  ['video.', 'generate_2'],
  ['creatives.', 'generate_2'],
  ['ads.', 'ads_test'],
  ['klaviyo.', 'retention'],
  ['retention.', 'retention'],
  // Comentário → direct (M15; ADR-073): é conversa com o cliente depois do conteúdo, como o e-mail e o SMS.
  ['social.', 'retention'],
];

/**
 * De um agente ao seu departamento (M12; ADR-055 §3). Serve ao "Ajustar": uma entrega vive no departamento do agente que a fez, para a média
 * de "certo de primeira". A0 (Alfred) e A10 (Instrutor) são da operação (como `departmentOfCard` para `agent.apply_revision`): `research`.
 * Um agente criado pela tela (`U…`) também cai em `research`. É a MESMA fonte de ambos os lados (API e testes).
 */
const BY_AGENT: Readonly<Record<string, DepartmentId>> = {
  A0: 'research',
  A1: 'research',
  A2: 'research',
  A3: 'generate_1',
  A4: 'page_builder',
  A5: 'page_builder',
  A6: 'generate_2',
  A7: 'ads_test',
  A8: 'ads_scale',
  A9: 'retention',
  A10: 'research',
  // O Research (M14; ADR-057): garimpa e tria candidatos antes do A1.
  A11: 'research',
};

export function departmentOfAgent(agent: string | null): DepartmentId | null {
  if (agent === null) return null;
  return BY_AGENT[agent] ?? (agent.startsWith('U') ? 'research' : null);
}

export function departmentOf(actionType: string): DepartmentId | null {
  return (
    BY_ACTION[actionType] ??
    BY_PREFIX.find(([prefix]) => actionType.startsWith(prefix))?.[1] ??
    null
  );
}

/** O departamento de um cartão: o que o resumo gravou (os resultados terminais dizem o seu), senão o do tipo da ação. */
export function departmentOfCard(
  card: Pick<ApprovalCard, 'actionType'> & { summary?: { kind: string; department?: string } },
): DepartmentId | null {
  const stored = card.summary?.kind === 'outcome' ? card.summary.department : undefined;
  return stored !== undefined && isDepartmentId(stored) ? stored : departmentOf(card.actionType);
}

/**
 * Um número do bloco: já FORMATADO pela Alfred (a tela não calcula nem converte; INV-010 fica do lado do servidor). `value` nulo é
 * "sem dados" (INV-011): nunca zero inventado. `compare` só vem quando o dado sustenta a comparação (o mesmo número no período anterior).
 */
export const DepartmentNumber = z.strictObject({
  key: z.string().min(1).max(60),
  label: z.string().min(1).max(80),
  value: z.string().min(1).max(60).nullable(),
  compare: z
    .strictObject({
      /** "vs. 7 dias antes", "vs. ontem"… */
      label: z.string().min(1).max(60),
      /** A diferença já formatada ("+3", "−12%", "US$ −4,00"). */
      delta: z.string().min(1).max(40),
    })
    .optional(),
});
export type DepartmentNumber = z.infer<typeof DepartmentNumber>;

export const DepartmentView = z.strictObject({
  id: DepartmentId,
  name: z.string().min(1),
  short: z.string().min(1),
  /** 3 a 4 números com comparação (ADR-054 ponto 1); até 7 em "Ads teste", que soma a regra teste→escala (M12; ADR-055 §5). */
  numbers: z.array(DepartmentNumber).max(7),
  /** Os cartões ABERTOS (esperando o dono) deste departamento, pelo prazo que vence primeiro. */
  cards: z.array(ApprovalCard),
  updatedAt: IsoDateTime,
});
export type DepartmentView = z.infer<typeof DepartmentView>;

export const DepartmentsResponse = z.strictObject({
  generatedAt: IsoDateTime,
  departments: z.array(DepartmentView).length(DEPARTMENT_IDS.length),
});
export type DepartmentsResponse = z.infer<typeof DepartmentsResponse>;
