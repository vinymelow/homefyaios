/**
 * Definição de cada agente (ADR-024, ADR-034): o arquivo de `.claude/agents/` é a fonte canônica do prompt, das skills e do
 * conhecimento que a ficha cita. O MESMO arquivo serve ao modo manual (Claude Code) e à app, então aqui só se LÊ: nada do
 * texto do agente é reescrito em código. Os parâmetros de execução (modelo, turnos, teto em dólares) ficam em `config.ts`.
 */
import { existsSync, readFileSync, readdirSync } from 'node:fs';
import { join } from 'node:path';
import { AGENT_IDS } from '@homefy/contracts';
import { parse } from 'yaml';
import { z } from 'zod';
import { claudePath, resourceRoot } from '../lib/resources';

export type AgentId = (typeof AGENT_IDS)[number];

const Front = z.object({
  name: z.string().min(1),
  description: z.string().min(1),
  model: z.enum(['opus', 'sonnet', 'haiku']),
  skills: z.array(z.string().min(1)).default([]),
});

export interface AgentDefinition {
  id: AgentId;
  /** `product-analyst`: o nome do arquivo de agente do modo manual. */
  name: string;
  /** O caminho do arquivo a partir da raiz do repositório (`.claude/agents/a1-product-analyst.md`): é o endereço dele na camada (ADR-049). */
  file: string;
  description: string;
  /** O modelo que o arquivo recomenda; a configuração do processo pode trocá-lo. */
  fileModel: 'opus' | 'sonnet' | 'haiku';
  skills: string[];
  /** Os arquivos de conhecimento que a ficha manda ler (caminhos reais; os "<categoria>" ficam com a ferramenta). */
  knowledge: string[];
  /** O texto do agente, sem o frontmatter. */
  body: string;
}

export class AgentDefinitionError extends Error {
  constructor(file: string, why: string) {
    super(`agente ${file}: ${why}`);
    this.name = 'AgentDefinitionError';
  }
}

/** Separa o frontmatter YAML do corpo. */
function split(text: string): { data: unknown; body: string } | null {
  const m = /^---\r?\n([\s\S]*?)\r?\n---\r?\n?([\s\S]*)$/.exec(text);
  if (!m) return null;
  return { data: parse(m[1] ?? '') as unknown, body: (m[2] ?? '').replace(/\r\n/g, '\n') };
}

/** Os caminhos de `knowledge/…` do bloco `<knowledge>` que existem de verdade (um molde como `<categoria>.md` não é caminho). */
export function knowledgeOf(body: string): string[] {
  const block = /<knowledge>([\s\S]*?)<\/knowledge>/.exec(body)?.[1] ?? '';
  const found: string[] = [];
  for (const m of block.matchAll(/knowledge\/[A-Za-z0-9_./-]+\.(?:md|yaml)/g)) {
    const path = m[0];
    // Molde ("knowledge/categories/<the product's category>.md") não casa com a expressão; o resto precisa existir.
    if (!found.includes(path) && existsSync(join(resourceRoot(), path))) found.push(path);
  }
  return found;
}

export function loadAgentFile(file: string): AgentDefinition {
  const id = /^a(1[01]|[0-9])-/.exec(file)?.[1];
  if (id === undefined || !(AGENT_IDS as readonly string[]).includes(`A${id}`))
    throw new AgentDefinitionError(file, 'o nome do arquivo precisa começar por aN- (A0 a A11)');
  const text = readFileSync(claudePath('agents', file), 'utf8');
  const parts = split(text);
  if (!parts) throw new AgentDefinitionError(file, 'sem frontmatter');
  const front = Front.safeParse(parts.data);
  if (!front.success) {
    throw new AgentDefinitionError(
      file,
      front.error.issues.map((i) => `${i.path.join('.') || '(raiz)'}: ${i.message}`).join('; '),
    );
  }
  return {
    id: `A${id}` as AgentId,
    name: front.data.name,
    file: `.claude/agents/${file}`,
    description: front.data.description,
    fileModel: front.data.model,
    skills: front.data.skills,
    knowledge: knowledgeOf(parts.body),
    body: parts.body.trim(),
  };
}

/** Todos os agentes do pacote, por id (A0 a A11). */
export function loadAgentDefinitions(): ReadonlyMap<AgentId, AgentDefinition> {
  const files = readdirSync(claudePath('agents'))
    .filter((f) => f.endsWith('.md'))
    .sort();
  const byId = new Map<AgentId, AgentDefinition>();
  for (const file of files) {
    const def = loadAgentFile(file);
    if (byId.has(def.id))
      throw new AgentDefinitionError(file, `o agente ${def.id} aparece em dois arquivos`);
    byId.set(def.id, def);
  }
  return byId;
}

/** O texto de uma skill (`SKILL.md`), sem o frontmatter. */
export function loadSkill(name: string): string {
  const path = claudePath('skills', name, 'SKILL.md');
  if (!existsSync(path)) throw new AgentDefinitionError(name, 'skill inexistente');
  const parts = split(readFileSync(path, 'utf8'));
  if (!parts) throw new AgentDefinitionError(name, 'skill sem frontmatter');
  return parts.body.trim();
}

export const AGENT_IDS_LIST: readonly AgentId[] = AGENT_IDS;
