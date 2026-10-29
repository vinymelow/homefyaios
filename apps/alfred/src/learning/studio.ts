/**
 * A tela Agentes, lida do código e do banco (M11; ADR-049 §6 e §7; IMPLEMENTATION §8.8; ROADMAP T-1108 e T-1109). Serve a `GET /api/agents` e
 * `GET /api/agents/:id`.
 *
 *  - O que o agente faz e quem o aciona: a ficha em português (`agents/profiles.ts`) e a descrição do arquivo (`.claude/agents/`).
 *  - O que ele PODE fazer: as ferramentas do registro (`agents/tools/catalog.ts`), nunca o texto do agente nem a tela. O que ele NÃO tem: credencial
 *    de escrita (INV-001), web, executor.
 *  - O conhecimento: as skills e os arquivos que a ficha montada carrega.
 *  - Lições, histórico e pedidos de construção: `agent_revisions` (com a decisão) e `build_requests`.
 *  - Entregas e custo: `agent_tasks` (o custo da IA, em micro-dólares, INV-010).
 *
 * Só lê. Mudar um agente é um pedido ao Instrutor que volta como cartão (`studio-requests.ts`); desativar e reativar passam pelo aplicador.
 */
import {
  AgentNote,
  AgentProposal,
  AgentRevision,
  BuildRequest,
  CUSTOM_AGENT_ID,
} from '@homefy/contracts/agents';
import type {
  StudioAgentDetail,
  StudioAgentItem,
  StudioAgentsResponse,
  StudioBuildRequest,
  StudioCost,
  StudioRevision,
  StudioTask,
  StudioTool,
} from '@homefy/contracts/studio';
import { NotFoundError } from '@homefy/core';
import type { Queryable } from '@homefy/db';
import {
  readAgentStates,
  readCustomAgents,
  type AgentState,
  type CustomAgent,
} from '../agents/custom';
import { disableProblem } from '../agents/dependencies';
import type { AgentDefinition, AgentId } from '../agents/definitions';
import { AGENT_PROFILES, NO_AGENT_HAS } from '../agents/profiles';
import {
  AGENT_BUILTIN_TOOLS,
  AGENT_TOOLS,
  CUSTOM_AGENT_TOOLS,
  toolLabel,
} from '../agents/tools/catalog';
import type { OutputAgentId } from '@homefy/contracts/agents';

export interface StudioDeps {
  /** Os agentes do pacote (`loadAgentDefinitions()`), lidos dos arquivos no boot. */
  definitions: ReadonlyMap<AgentId, AgentDefinition>;
  /** Os playbooks que dependem de cada agente (`playbookDependents`): desativar é recusado enquanto houver. */
  dependents: ReadonlyMap<string, readonly string[]>;
}

export { disableProblem, playbookDependents } from '../agents/dependencies';

const isCustom = (id: string): boolean => CUSTOM_AGENT_ID.test(id);
const iso = (d: Date | null): string | null => (d ? d.toISOString() : null);

// --- Revisões -----------------------------------------------------------------------------------------------------

interface RevisionRow {
  id: string;
  agent: string;
  kind: StudioRevision['kind'];
  scope: StudioRevision['scope'];
  scope_ref: string | null;
  content: unknown;
  reverts_revision_id: string | null;
  created_at: Date;
  decision: 'applied' | 'rejected' | null;
  reason: 'owner' | 'regression' | null;
  decided_at: Date | null;
  undone: boolean;
  card_code: number | null;
}

const REVISION_SQL = `
  SELECT r.id, r.agent, r.kind, r.scope, r.scope_ref, r.content, r.reverts_revision_id, r.created_at,
         d.decision, d.reason, d.decided_at,
         EXISTS (SELECT 1 FROM agent_revisions u JOIN agent_revision_decisions ud ON ud.revision_id = u.id AND ud.decision = 'applied'
                  WHERE u.reverts_revision_id = r.id) AS undone,
         (SELECT a.short_code FROM proposals p JOIN approvals a ON a.proposal_id = p.id
           WHERE p.action_type = 'agent.apply_revision' AND p.payload ->> 'revisionId' = r.id::text
             AND p.status = 'awaiting_approval'
           ORDER BY p.created_at DESC LIMIT 1) AS card_code
    FROM agent_revisions r LEFT JOIN agent_revision_decisions d ON d.revision_id = r.id`;

function revisionOf(row: RevisionRow): StudioRevision {
  const parsed = AgentRevision.safeParse(row.content);
  const content = parsed.success ? parsed.data : null;
  return {
    id: row.id,
    agent: row.agent,
    kind: row.kind,
    scope: row.scope,
    scopeRef: row.scope_ref,
    rule: content?.rule ?? null,
    ownerSummary: content?.owner_summary ?? 'Revisão sem resumo legível.',
    changes:
      content?.changes.map((c) => ({ path: c.path, before: c.before, after: c.after })) ?? [],
    testCase: content?.test_case
      ? {
          input: content.test_case.input,
          mustNot: content.test_case.must_not,
          expected: content.test_case.expected,
        }
      : null,
    newAgent: content?.new_agent
      ? {
          slug: content.new_agent.slug,
          name: content.new_agent.name,
          outputContract: content.new_agent.output_contract,
        }
      : null,
    revertsRevisionId: row.reverts_revision_id,
    status:
      row.decision === null
        ? 'proposed'
        : row.decision === 'rejected'
          ? 'rejected'
          : row.undone
            ? 'undone'
            : 'applied',
    reason: row.reason,
    createdAt: row.created_at.toISOString(),
    decidedAt: iso(row.decided_at),
    cardCode: row.card_code,
  };
}

async function readRevisions(db: Queryable, agent: string): Promise<StudioRevision[]> {
  const { rows } = await db.query<RevisionRow>(
    `${REVISION_SQL} WHERE r.agent = $1 ORDER BY r.created_at DESC, r.id DESC LIMIT 60`,
    [agent],
  );
  return rows.map(revisionOf);
}

/** O que vale hoje: lições e edições aplicadas e não desfeitas (a inversa de um "desfazer" não conta como lição). */
const inForce = (r: StudioRevision): boolean =>
  (r.kind === 'lesson' || r.kind === 'edit') && r.status === 'applied' && !r.revertsRevisionId;

// --- Pedidos de construção ----------------------------------------------------------------------------------------

function buildRequestOf(row: {
  id: string;
  agent: string | null;
  origin: StudioBuildRequest['origin'];
  title: string;
  content: unknown;
  created_at: Date;
}): StudioBuildRequest {
  const parsed = BuildRequest.safeParse(row.content);
  return {
    id: row.id,
    agent: row.agent,
    origin: row.origin,
    title: row.title,
    missing: parsed.success
      ? parsed.data.missing.map((m) => ({ kind: m.kind, description: m.description }))
      : [],
    ownerRequest: parsed.success ? parsed.data.owner_request : '',
    ownerSummary: parsed.success ? parsed.data.owner_summary : row.title,
    createdAt: row.created_at.toISOString(),
  };
}

const BUILD_SQL = 'SELECT id, agent, origin, title, content, created_at FROM build_requests';

// --- Entregas e custo ---------------------------------------------------------------------------------------------

const TASK_LABEL: Readonly<Record<string, string>> = {
  lesson: 'Lição a partir da sua queixa',
  change_request: 'Pedido de mudança',
  create_request: 'Pedido de agente novo',
  insight_retro: 'Retro da semana',
  retention_draft: 'Rascunho de e-mail',
  discovery_candidate: 'Candidato da Descoberta',
  creative_audit: 'Auditoria de um vídeo',
  custom_run: 'Rodar',
};

interface TaskRow {
  id: string;
  status: StudioTask['status'];
  created_at: Date;
  finished_at: Date | null;
  cost_usd_micros: string | null;
  model: string;
  product_id: string | null;
  title: string | null;
  job: { kind?: unknown; stepId?: unknown; question?: unknown; contract?: unknown } | null;
  output: unknown;
  error: string | null;
  card_code: number | null;
}

function taskOf(row: TaskRow, custom: CustomAgent | null): StudioTask {
  const kind = typeof row.job?.kind === 'string' ? row.job.kind : null;
  const label = kind ? (TASK_LABEL[kind] ?? 'Tarefa') : 'Passo do playbook';
  const note = custom?.outputContract === 'AgentNote' ? AgentNote.safeParse(row.output) : null;
  const proposal =
    custom?.outputContract === 'AgentProposal' ? AgentProposal.safeParse(row.output) : null;
  return {
    id: row.id,
    status: row.status,
    createdAt: row.created_at.toISOString(),
    finishedAt: iso(row.finished_at),
    costUsdMicros: row.cost_usd_micros === null ? null : Number(row.cost_usd_micros),
    model: row.model,
    product: row.product_id && row.title ? { id: row.product_id, title: row.title } : null,
    label,
    question: typeof row.job?.question === 'string' ? row.job.question : null,
    note: note?.success ? note.data : null,
    proposal: proposal?.success ? proposal.data : null,
    cardCode: row.card_code,
    error: row.status === 'succeeded' || row.status === 'running' ? null : row.error,
  };
}

async function readTasks(
  db: Queryable,
  agent: string,
  custom: CustomAgent | null,
): Promise<StudioTask[]> {
  const { rows } = await db.query<TaskRow>(
    `SELECT t.id, t.status, t.created_at, t.finished_at, t.cost_usd_micros::text AS cost_usd_micros, t.model,
            t.product_id, p.title, t.input -> 'job' AS job, t.output, t.error,
            (SELECT a.short_code FROM proposals pr JOIN approvals a ON a.proposal_id = pr.id
              WHERE pr.agent_task_id = t.id ORDER BY pr.created_at DESC LIMIT 1) AS card_code
       FROM agent_tasks t LEFT JOIN products p ON p.id = t.product_id
      WHERE t.agent = $1 ORDER BY t.created_at DESC, t.id DESC LIMIT 8`,
    [agent],
  );
  return rows.map((r) => taskOf(r, custom));
}

interface CostRow {
  agent: string;
  tasks30d: number;
  cost30d: string;
  total: string;
  last_at: Date | null;
}

async function readCosts(db: Queryable, agent: string | null): Promise<Map<string, CostRow>> {
  const { rows } = await db.query<CostRow>(
    `SELECT agent,
            count(*) FILTER (WHERE created_at > now() - interval '30 days')::int AS tasks30d,
            coalesce(sum(cost_usd_micros) FILTER (WHERE created_at > now() - interval '30 days'), 0)::text AS cost30d,
            coalesce(sum(cost_usd_micros), 0)::text AS total,
            max(created_at) AS last_at
       FROM agent_tasks ${agent ? 'WHERE agent = $1' : ''} GROUP BY agent`,
    agent ? [agent] : [],
  );
  return new Map(rows.map((r) => [r.agent, r]));
}

const costOf = (row: CostRow | undefined): StudioCost => ({
  tasks30d: row?.tasks30d ?? 0,
  costUsdMicros30d: Number(row?.cost30d ?? 0),
  costUsdMicrosTotal: Number(row?.total ?? 0),
});

// --- A ficha ------------------------------------------------------------------------------------------------------

const toolsOf = (names: readonly string[], builtin: readonly string[]): StudioTool[] => [
  ...names.map((name) => ({ name, label: toolLabel(name), builtin: false })),
  ...builtin.map((name) => ({ name, label: toolLabel(name), builtin: true })),
];

function lacksOf(tools: readonly StudioTool[], custom: boolean): string[] {
  const names = new Set(tools.map((t) => t.name));
  const lacks = [...NO_AGENT_HAS];
  if (!names.has('fetch_page') && !names.has('WebSearch')) {
    lacks.push('Internet: não lê páginas de fora');
  }
  lacks.push('Arquivos e terminal: não tem');
  if (custom) {
    lacks.push('Playbook: só roda quando você pede (botão Rodar)');
    lacks.push('Contrato próprio: devolve só uma nota (AgentNote) ou uma proposta (AgentProposal)');
  }
  return lacks;
}

const stateOf = (states: ReadonlyMap<string, AgentState>, id: string): AgentState =>
  states.get(id) ?? { status: 'active', since: null };

interface CountRow {
  agent: string;
  lessons: number;
  pending: number;
}

async function readCounts(db: Queryable): Promise<Map<string, CountRow>> {
  const { rows } = await db.query<CountRow>(
    `SELECT r.agent,
            count(*) FILTER (WHERE r.kind IN ('lesson', 'edit') AND r.reverts_revision_id IS NULL AND d.decision = 'applied'
                              AND NOT EXISTS (SELECT 1 FROM agent_revisions u JOIN agent_revision_decisions ud
                                                ON ud.revision_id = u.id AND ud.decision = 'applied'
                                               WHERE u.reverts_revision_id = r.id))::int AS lessons,
            count(*) FILTER (WHERE d.id IS NULL)::int AS pending
       FROM agent_revisions r LEFT JOIN agent_revision_decisions d ON d.revision_id = r.id
      GROUP BY r.agent`,
  );
  return new Map(rows.map((r) => [r.agent, r]));
}

/** `GET /api/agents`: um cartão por agente (do pacote e criados), os agentes pedidos que esperam o dono e os pedidos de construção sem agente. */
export async function listStudioAgents(
  db: Queryable,
  deps: StudioDeps,
): Promise<StudioAgentsResponse> {
  const [custom, states, counts, costs] = [
    await readCustomAgents(db),
    await readAgentStates(db),
    await readCounts(db),
    await readCosts(db, null),
  ];
  const item = (
    id: string,
    origin: StudioAgentItem['origin'],
    name: string,
    slug: string,
    summary: string,
  ): StudioAgentItem => ({
    id,
    origin,
    name,
    slug,
    summary,
    status: stateOf(states, id).status,
    lessons: counts.get(id)?.lessons ?? 0,
    pending: counts.get(id)?.pending ?? 0,
    cost: costOf(costs.get(id)),
    lastTaskAt: iso(costs.get(id)?.last_at ?? null),
  });
  const items: StudioAgentItem[] = [];
  for (const [id, def] of [...deps.definitions].sort(
    ([a], [b]) => Number(a.slice(1)) - Number(b.slice(1)),
  )) {
    const profile = AGENT_PROFILES[id];
    items.push(item(id, 'package', profile.name, def.name, profile.summary));
  }
  for (const agent of custom) {
    items.push(item(agent.id, 'custom', agent.name, agent.slug, agent.ownerSummary));
  }

  const creates = await db.query<RevisionRow>(
    `${REVISION_SQL} WHERE r.kind = 'create' AND d.id IS NULL ORDER BY r.created_at DESC LIMIT 10`,
  );
  const builds = await db.query<Parameters<typeof buildRequestOf>[0]>(
    `${BUILD_SQL} WHERE agent IS NULL AND created_at > now() - interval '30 days' ORDER BY created_at DESC LIMIT 10`,
  );
  return {
    items,
    pendingCreates: creates.rows.map(revisionOf),
    buildRequests: builds.rows.map(buildRequestOf),
  };
}

/** `GET /api/agents/:id`: a ficha completa. */
export async function studioAgentDetail(
  db: Queryable,
  deps: StudioDeps,
  id: string,
): Promise<StudioAgentDetail> {
  const custom = isCustom(id)
    ? ((await readCustomAgents(db)).find((a) => a.id === id) ?? null)
    : null;
  const def = isCustom(id) ? null : (deps.definitions.get(id as AgentId) ?? null);
  if (!custom && !def) throw new NotFoundError('agent.not_found', 'Agente não encontrado.');

  const states = await readAgentStates(db);
  const state = stateOf(states, id);
  const revisions = await readRevisions(db, id);
  const builds = await db.query<Parameters<typeof buildRequestOf>[0]>(
    `${BUILD_SQL} WHERE agent = $1 ORDER BY created_at DESC LIMIT 10`,
    [id],
  );
  const tasks = await readTasks(db, id, custom);
  const cost = costOf((await readCosts(db, id)).get(id));
  const playbooks = deps.dependents.get(id) ?? [];
  const problem = disableProblem(id, playbooks);
  const common = {
    id,
    status: state.status,
    statusSince: iso(state.since),
    playbooks: [...playbooks],
    disable: { allowed: problem === null, reason: problem },
    lessons: revisions.filter(inForce),
    pending: revisions.filter((r) => r.status === 'proposed'),
    revisions,
    buildRequests: builds.rows.map(buildRequestOf),
    tasks,
    cost,
  };

  if (custom) {
    const tools = toolsOf(CUSTOM_AGENT_TOOLS, []);
    const body = custom.prompt.sources.find((s) => s.kind === 'agent')?.text ?? '';
    return {
      ...common,
      origin: 'custom',
      name: custom.name,
      slug: custom.slug,
      file: `.claude/agents/${custom.slug}.md`,
      description: body.slice(0, 600),
      summary: custom.ownerSummary,
      triggers: ['Você, pelo botão Rodar desta ficha'],
      model: null,
      outputContract: custom.outputContract,
      tools,
      lacks: lacksOf(tools, true),
      skills: custom.prompt.skills,
      knowledge: custom.prompt.knowledge,
      runnable: state.status === 'active',
    };
  }

  const definition = def as AgentDefinition;
  const profile = AGENT_PROFILES[definition.id];
  const output = definition.id === 'A0' ? null : (definition.id as OutputAgentId);
  const tools = output ? toolsOf(AGENT_TOOLS[output], AGENT_BUILTIN_TOOLS[output]) : [];
  return {
    ...common,
    origin: 'package',
    name: profile.name,
    slug: definition.name,
    file: definition.file,
    description: definition.description,
    summary: profile.summary,
    triggers: [...profile.triggers],
    model: definition.fileModel,
    outputContract: profile.output,
    tools,
    lacks: lacksOf(tools, false),
    skills: [...definition.skills],
    knowledge: [...definition.knowledge],
    runnable: false,
  };
}
