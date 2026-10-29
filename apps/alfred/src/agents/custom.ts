/**
 * Os agentes criados pela tela Agentes (`U01`–`U99`; M11; ADR-049 §7; IMPLEMENTATION §8.8; ROADMAP T-1109) e o estado ativo/desativado de todos.
 *
 * Um agente criado nasce de uma revisão `create` que o DONO aplicou (`agent_registry`, ação `created`): o texto dele (o arquivo do agente e, se o
 * Instrutor escreveu, uma skill e um arquivo de conhecimento NOVOS) mora na revisão, no banco, e não no repositório (a tela não escreve em
 * `.claude/`, ADR-049 "Alternativas"). A BASE do prompt dele é montada daqui, pelo mesmo `renderPrompt` dos agentes do pacote; lições e edições
 * aplicadas depois entram pela mesma camada (`overlay.ts`).
 *
 * O que um agente criado PODE fazer não vem do texto: ferramentas de leitura do catálogo (`CUSTOM_AGENT_TOOLS`), um dos contratos genéricos
 * (`AgentNote`, `AgentProposal`), os parâmetros de `AGENT_*_CUSTOM`, nenhuma credencial (INV-001). Desativar não apaga nada (INV-006, INV-009): o
 * estado de qualquer agente é a última linha `disabled`/`enabled` dele em `agent_registry`; sem linha, ativo.
 */
import { AgentRevision, type RevisionChange } from '@homefy/contracts/agents';
import type { Queryable } from '@homefy/db';
import {
  knowledgeText,
  renderPrompt,
  sha256,
  type AssembledPrompt,
  type PromptSource,
} from './prompts';

export const GENERIC_CONTRACTS = ['AgentNote', 'AgentProposal'] as const;
export type GenericContract = (typeof GENERIC_CONTRACTS)[number];

export interface CustomAgent {
  id: string;
  slug: string;
  name: string;
  outputContract: GenericContract;
  /** A revisão `create` aplicada. */
  revisionId: string;
  /** O resumo que o Instrutor escreveu para o dono no `create`. */
  ownerSummary: string;
  createdAt: Date;
  prompt: AssembledPrompt;
}

export type AgentStatus = 'active' | 'disabled';

export interface AgentState {
  status: AgentStatus;
  /** Desde quando (a última linha `disabled`/`enabled`); `null` = nunca mudou. */
  since: Date | null;
}

const SKILL_PATH = /^\.claude\/skills\/([a-z0-9][a-z0-9-]*)\/SKILL\.md$/;

/** A base do prompt de um agente criado: o arquivo dele, as skills e o conhecimento que o `create` escreveu, na mesma ordem dos do pacote. */
export function customPrompt(agent: string, revision: AgentRevision): AssembledPrompt {
  const created = revision.new_agent;
  if (revision.kind !== 'create' || !created) {
    throw new Error(`a revisão do ${agent} não é um create`);
  }
  const file = `.claude/agents/${created.slug}.md`;
  const sourceOf = (change: RevisionChange): PromptSource => {
    if (change.path === file) {
      return { kind: 'agent', path: change.path, name: null, text: change.after.trim() };
    }
    const skill = SKILL_PATH.exec(change.path)?.[1];
    if (skill) return { kind: 'skill', path: change.path, name: skill, text: change.after.trim() };
    return { kind: 'knowledge', path: change.path, name: null, text: knowledgeText(change.after) };
  };
  const all = revision.changes.map(sourceOf);
  const sources = [
    ...all.filter((s) => s.kind === 'agent'),
    ...all.filter((s) => s.kind === 'skill'),
    ...all.filter((s) => s.kind === 'knowledge'),
  ];
  const text = renderPrompt(agent, created.slug, sources);
  return {
    agent,
    name: created.slug,
    text,
    hash: sha256(text),
    skills: sources.filter((s) => s.kind === 'skill').map((s) => s.name as string),
    knowledge: sources.filter((s) => s.kind === 'knowledge').map((s) => s.path),
    sources,
  };
}

/** Os agentes criados pela tela (os `create` aplicados), com a base do prompt de cada um. Uma revisão que não passa no contrato fica de fora. */
export async function readCustomAgents(db: Queryable): Promise<CustomAgent[]> {
  const { rows } = await db.query<{
    agent: string;
    slug: string;
    output_contract: GenericContract;
    revision_id: string;
    created_at: Date;
    content: unknown;
  }>(
    `SELECT g.agent, g.slug, g.output_contract, g.revision_id, g.created_at, r.content
       FROM agent_registry g JOIN agent_revisions r ON r.id = g.revision_id
      WHERE g.action = 'created' ORDER BY g.agent`,
  );
  const out: CustomAgent[] = [];
  for (const row of rows) {
    const parsed = AgentRevision.safeParse(row.content);
    if (!parsed.success || parsed.data.kind !== 'create' || !parsed.data.new_agent) continue;
    out.push({
      id: row.agent,
      slug: row.slug,
      name: parsed.data.new_agent.name,
      outputContract: row.output_contract,
      revisionId: row.revision_id,
      ownerSummary: parsed.data.owner_summary,
      createdAt: row.created_at,
      prompt: customPrompt(row.agent, parsed.data),
    });
  }
  return out;
}

/** Um agente criado pela tela, ou `null` se não existe (ou ainda não foi aplicado). */
export async function readCustomAgent(db: Queryable, id: string): Promise<CustomAgent | null> {
  return (await readCustomAgents(db)).find((a) => a.id === id) ?? null;
}

/** O estado de cada agente que já foi desativado ou reativado (a última linha vale). Quem não aparece está ativo. */
export async function readAgentStates(db: Queryable): Promise<Map<string, AgentState>> {
  const { rows } = await db.query<{
    agent: string;
    action: 'disabled' | 'enabled';
    created_at: Date;
  }>(
    `SELECT DISTINCT ON (agent) agent, action, created_at
       FROM agent_registry WHERE action IN ('disabled', 'enabled')
      ORDER BY agent, created_at DESC, id DESC`,
  );
  return new Map(
    rows.map((r) => [
      r.agent,
      { status: r.action === 'disabled' ? 'disabled' : 'active', since: r.created_at },
    ]),
  );
}

export async function agentState(db: Queryable, agent: string): Promise<AgentState> {
  const { rows } = await db.query<{ action: 'disabled' | 'enabled'; created_at: Date }>(
    `SELECT action, created_at FROM agent_registry
      WHERE agent = $1 AND action IN ('disabled', 'enabled')
      ORDER BY created_at DESC, id DESC LIMIT 1`,
    [agent],
  );
  const row = rows[0];
  if (!row) return { status: 'active', since: null };
  return { status: row.action === 'disabled' ? 'disabled' : 'active', since: row.created_at };
}
