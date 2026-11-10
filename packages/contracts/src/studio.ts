/**
 * O estúdio de agentes, a tela **Agentes** do Jarvis (M11; ADR-049 §6 e §7; IMPLEMENTATION.md §8.8; ROADMAP T-1108 e T-1109): as respostas de
 * `GET /api/agents` e `GET /api/agents/:id` (a ficha) e os corpos dos pedidos (`POST /api/agents/:id/requests`, `POST /api/agents/requests`,
 * `POST /api/agents/:id/run`, `…/disable`, `…/enable`).
 *
 * A ficha é LIDA do código e do banco: as ferramentas vêm do registro de ferramentas (nunca da tela, nunca do texto do agente), o conhecimento da
 * ficha montada, as lições e o histórico de `agent_revisions`, as entregas e o custo de `agent_tasks`. Nada aqui muda um agente: mudar é um pedido
 * ao Instrutor, que volta como cartão para o dono aprovar.
 *
 * Fora do índice principal, como `learning`: só a tela Agentes importa (INV-023). Uso: `import { AgentDetail } from '@homefy/contracts/studio'`.
 */
import { z } from 'zod';
import { AgentNote, AgentProposal } from './agents/agent-generic';
import { Channel, IsoDateTime, MicroUsd, Uuid } from './primitives';

const strict = z.strictObject;

/** Um agente do pacote (`A0`–`A11`) ou criado pela tela (`U01`–`U99`). */
export const STUDIO_AGENT_ID = /^(A([0-9]|1[01])|U(0[1-9]|[1-9][0-9]))$/;
export const StudioAgentId = z.string().regex(STUDIO_AGENT_ID, 'agente: A0 a A11 ou U01 a U99');
export type StudioAgentId = z.infer<typeof StudioAgentId>;

export const AGENT_STATUSES = ['active', 'disabled'] as const;
export const AgentStatus = z.enum(AGENT_STATUSES);
export type AgentStatus = z.infer<typeof AgentStatus>;

/** `package`: o arquivo está no repositório (`.claude/agents/`); `custom`: nasceu de uma revisão `create` aplicada pelo dono. */
export const AgentOrigin = z.enum(['package', 'custom']);
export type AgentOrigin = z.infer<typeof AgentOrigin>;

export const STUDIO_REVISION_KINDS = ['lesson', 'edit', 'create', 'disable', 'enable'] as const;

/** Uma revisão como a ficha a mostra: o diff, o resumo em português e o que aconteceu com ela. */
export const StudioRevision = strict({
  id: Uuid,
  agent: StudioAgentId,
  kind: z.enum(STUDIO_REVISION_KINDS),
  scope: z.enum(['product', 'category', 'agent', 'all']),
  scopeRef: z.string().nullable(),
  rule: z.string().nullable(),
  ownerSummary: z.string(),
  changes: z.array(strict({ path: z.string(), before: z.string(), after: z.string() })),
  testCase: strict({ input: z.string(), mustNot: z.string(), expected: z.string() }).nullable(),
  /** Só num `create`: o agente novo. */
  newAgent: strict({ slug: z.string(), name: z.string(), outputContract: z.string() }).nullable(),
  revertsRevisionId: Uuid.nullable(),
  /** `proposed` (espera o dono), `applied`, `rejected` ou `undone` (aplicada e depois desfeita por outra revisão). */
  status: z.enum(['proposed', 'applied', 'rejected', 'undone']),
  /** Por que foi rejeitada: o dono, ou um caso antigo que voltaria a falhar. */
  reason: z.enum(['owner', 'regression']).nullable(),
  createdAt: IsoDateTime,
  decidedAt: IsoDateTime.nullable(),
  /** O cartão da revisão ainda aberto (o número curto), quando há. */
  cardCode: z.number().int().positive().nullable(),
});
export type StudioRevision = z.infer<typeof StudioRevision>;

/** O que falta em código para atender um pedido (o `BuildRequest` do Instrutor): a tela diz "Precisa de construção". */
export const StudioBuildRequest = strict({
  id: Uuid,
  agent: StudioAgentId.nullable(),
  origin: z.enum(['change_request', 'feedback', 'refused_revision']),
  title: z.string(),
  missing: z.array(strict({ kind: z.string(), description: z.string() })),
  ownerRequest: z.string(),
  ownerSummary: z.string(),
  createdAt: IsoDateTime,
});
export type StudioBuildRequest = z.infer<typeof StudioBuildRequest>;

/** Uma ferramenta que o agente recebe, lida do registro de ferramentas (só leitura; a tela nunca a muda). */
export const StudioTool = strict({
  name: z.string(),
  /** O que a ferramenta faz, em português. */
  label: z.string(),
  /** Nativa do SDK (a busca na web do A2) ou do Alfred. */
  builtin: z.boolean(),
});
export type StudioTool = z.infer<typeof StudioTool>;

/** Uma entrega do agente: a tarefa, o custo e, num agente criado pela tela, a pergunta e a resposta (`AgentNote` ou `AgentProposal`). */
export const StudioTask = strict({
  id: Uuid,
  status: z.enum(['running', 'succeeded', 'invalid_output', 'budget_exceeded', 'error']),
  createdAt: IsoDateTime,
  finishedAt: IsoDateTime.nullable(),
  costUsdMicros: MicroUsd.nullable(),
  model: z.string(),
  product: strict({ id: Uuid, title: z.string() }).nullable(),
  /** O que a tarefa foi, em português curto ("Passo do playbook", "Rodar", "Retro da semana"…). */
  label: z.string(),
  question: z.string().nullable(),
  note: AgentNote.nullable(),
  proposal: AgentProposal.nullable(),
  /** O cartão aberto pela proposta, quando há. */
  cardCode: z.number().int().positive().nullable(),
  error: z.string().nullable(),
});
export type StudioTask = z.infer<typeof StudioTask>;

/** Desativar: se pode, ou por quê não (o playbook que depende do agente, o papel que não sai). */
export const StudioToggle = strict({ allowed: z.boolean(), reason: z.string().nullable() });
export type StudioToggle = z.infer<typeof StudioToggle>;

export const StudioCost = strict({
  /** Tarefas e custo de IA nos últimos 30 dias (micro-dólares, INV-010). */
  tasks30d: z.number().int().min(0),
  costUsdMicros30d: MicroUsd,
  costUsdMicrosTotal: MicroUsd,
});
export type StudioCost = z.infer<typeof StudioCost>;

/** Uma linha da lista: o essencial do cartão. */
export const StudioAgentItem = strict({
  id: StudioAgentId,
  origin: AgentOrigin,
  /** O nome em português (`Analista de Produto`), ou o que o dono deu ao criar. */
  name: z.string(),
  /** O nome do arquivo (`product-analyst`). */
  slug: z.string(),
  /** O que faz, em uma frase, em português. */
  summary: z.string(),
  status: AgentStatus,
  /** Lições e mudanças que valem hoje (aplicadas e não desfeitas). */
  lessons: z.number().int().min(0),
  /** Revisões esperando o dono. */
  pending: z.number().int().min(0),
  cost: StudioCost,
  lastTaskAt: IsoDateTime.nullable(),
});
export type StudioAgentItem = z.infer<typeof StudioAgentItem>;

/** `GET /api/agents`: os agentes, os pedidos de criação esperando o dono e os pedidos de construção recentes. */
export const StudioAgentsResponse = strict({
  items: z.array(StudioAgentItem),
  /** Revisões `create` ainda sem decisão (o agente ainda não existe). */
  pendingCreates: z.array(StudioRevision),
  /** Pedidos de construção dos últimos 30 dias sem agente (um agente novo que precisa de código). */
  buildRequests: z.array(StudioBuildRequest),
});
export type StudioAgentsResponse = z.infer<typeof StudioAgentsResponse>;

/** `GET /api/agents/:id`: a ficha completa. */
export const StudioAgentDetail = strict({
  id: StudioAgentId,
  origin: AgentOrigin,
  name: z.string(),
  slug: z.string(),
  /** O arquivo do agente (`.claude/agents/a1-product-analyst.md`). */
  file: z.string(),
  /** A descrição da ficha, como está no arquivo (inglês: é o que o modelo lê). */
  description: z.string(),
  summary: z.string(),
  /** Quem aciona o agente, em português. */
  triggers: z.array(z.string()),
  status: AgentStatus,
  statusSince: IsoDateTime.nullable(),
  /** O modelo que a ficha recomenda (a configuração do processo pode trocá-lo). */
  model: z.string().nullable(),
  /** O contrato da saída (`IntelBrief`, `AgentNote`…), ou `null` (o A0 não tem tarefa na app). */
  outputContract: z.string().nullable(),
  tools: z.array(StudioTool),
  /** O que o agente NÃO tem, em português (credencial de escrita, web, executor…). */
  lacks: z.array(z.string()),
  skills: z.array(z.string()),
  knowledge: z.array(z.string()),
  /** Os playbooks que dependem do agente (desativar é recusado enquanto houver). */
  playbooks: z.array(z.string()),
  disable: StudioToggle,
  /** Lições e mudanças que valem hoje. */
  lessons: z.array(StudioRevision),
  /** Revisões esperando o dono ("Aplicar esta mudança?"). */
  pending: z.array(StudioRevision),
  /** Todo o histórico, da mais nova para a mais antiga. */
  revisions: z.array(StudioRevision),
  buildRequests: z.array(StudioBuildRequest),
  tasks: z.array(StudioTask),
  cost: StudioCost,
  /** Só num agente criado pela tela: dá para rodar sob demanda (ativo e com contrato genérico). */
  runnable: z.boolean(),
});
export type StudioAgentDetail = z.infer<typeof StudioAgentDetail>;

/** "Pedir mudança" e "Criar agente": o texto do dono (digitado ou ditado). É instrução do dono; o que ele citar de fora continua dado (INV-004). */
export const StudioRequest = strict({
  text: z.string().trim().min(3, 'diga o que mudar').max(2_000),
  channel: Channel,
});
export type StudioRequest = z.infer<typeof StudioRequest>;

/** `202` dos pedidos: o pedido entrou na fila do Instrutor (ou do agente, no "Rodar"); a resposta chega como cartão ou na ficha. */
export const StudioAccepted = strict({
  requestId: Uuid,
  detail: z.string().min(1).max(400),
});
export type StudioAccepted = z.infer<typeof StudioAccepted>;

/** "Rodar" um agente criado pela tela: a pergunta do dono. */
export const StudioRunRequest = strict({
  question: z.string().trim().min(3, 'escreva a pergunta').max(2_000),
});
export type StudioRunRequest = z.infer<typeof StudioRunRequest>;

/** Desativar ou reativar (passkey recente): o estado novo, a revisão gravada e a frase para o dono. */
export const StudioToggleResponse = strict({
  agent: StudioAgentId,
  status: AgentStatus,
  revisionId: Uuid,
  detail: z.string(),
});
export type StudioToggleResponse = z.infer<typeof StudioToggleResponse>;
