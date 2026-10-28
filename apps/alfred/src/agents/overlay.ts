/**
 * A camada de revisões sobre o prompt de um agente (M11; ADR-049 §4; IMPLEMENTATION §8.8; ROADMAP T-1103).
 *
 * A BASE é o prompt montado dos arquivos do repositório (`prompts.ts`, ADR-024: o hash dela é o de `prompts.lock.json` e `check:rules` continua
 * a conferi-la). A CAMADA são as revisões que o dono APLICOU (`agent_revisions` com decisão `applied` em `agent_revision_decisions`), na ordem em
 * que foram aplicadas. O prompt de uma tarefa = a base com o texto de cada pedaço trocado pela camada; a versão (`agent_tasks.prompt_version`) =
 * o hash da base quando não há camada, ou `sha256(base + camada)` quando há.
 *
 * O que a camada NÃO pode fazer, por construção: ela só devolve TEXTO. O modelo, os turnos, o teto em dólares, o prazo, as ferramentas e o
 * ambiente do subprocesso vêm de `settings.ts`, de `tools/registry.ts` e do runner, que nunca leem a camada; o contrato `AgentRevision` não tem
 * campo para nada disso, e cada revisão é validada de novo aqui (defesa em profundidade: caminho proibido, texto de frontmatter ou credencial,
 * revisão que não é `lesson` nem `edit`, tudo fica de fora).
 *
 * Uma revisão entra inteira ou não entra: se um trecho `before` não aparece exatamente uma vez no texto de agora (a base mudou por baixo), ela é
 * pulada e registrada em `skipped`. Desfazer é aplicar a revisão inversa, que vem depois na ordem (INV-009: nada é apagado).
 *
 * `AGENT_OVERLAY=off` desliga a camada inteira (ADR-049, reversão): o prompt volta a ser só a base, sem ler o banco.
 */
import { existsSync, readdirSync, readFileSync } from 'node:fs';
import {
  AgentRevision,
  revisionPathProblem,
  revisionTextProblem,
  type RevisionChange,
} from '@homefy/contracts/agents';
import type { Queryable } from '@homefy/db';
import { resourceRoot } from '../lib/resources';
import {
  knowledgeText,
  renderPrompt,
  sha256,
  type AssembledPrompt,
  type PromptSource,
} from './prompts';
import type { AgentOverlayMode } from './settings';
import { matchCategory } from './tools/policy';

export { AGENT_OVERLAY_MODES, type AgentOverlayMode } from './settings';

/** Uma revisão aplicada, como o banco a guarda (o conteúdo é revalidado contra o contrato antes de entrar). */
export interface AppliedRevision {
  id: string;
  agent: string;
  scope: string;
  scopeRef: string | null;
  contentHash: string;
  content: unknown;
}

/** O contexto da tarefa que decide quais revisões de escopo estreito valem: o produto e a categoria dele (o slug de `knowledge/categories`). */
export interface OverlayContext {
  productId: string | null;
  category: string | null;
}

export interface SkippedRevision {
  revisionId: string;
  reason: string;
}

export interface ComposedPrompt extends AssembledPrompt {
  /** O hash da base (o de `prompts.lock.json`). */
  baseHash: string;
  /** O hash da camada ativa, ou `null` sem camada (então `hash === baseHash`). */
  layerHash: string | null;
  /** As revisões que entraram, na ordem em que foram aplicadas. */
  revisions: readonly string[];
  /** As que ficaram de fora, com o motivo (o carregador registra; a tarefa roda sem elas). */
  skipped: readonly SkippedRevision[];
  /**
   * Arquivos revisados que NÃO estão no prompt, mas que uma ferramenta entrega ao agente (o arquivo da categoria, pelo `get_category_rules`): o
   * texto já com a camada. A ferramenta usa este texto em vez do disco, e ele também está coberto pelo hash da camada.
   */
  files: ReadonlyMap<string, string>;
}

/** A base sem camada: o prompt dos arquivos, versão = o hash do lock. */
export function baseOnly(base: AssembledPrompt): ComposedPrompt {
  return {
    ...base,
    baseHash: base.hash,
    layerHash: null,
    revisions: [],
    skipped: [],
    files: new Map(),
  };
}

/** Troca um trecho que aparece exatamente uma vez; `before` vazio acrescenta ao fim. `null` = não deu (o trecho sumiu ou se repete). */
export function applyChange(text: string, change: RevisionChange): string | null {
  if (change.before === '') {
    if (change.after === '') return text;
    return text === '' ? change.after.trim() : `${text}\n\n${change.after.trim()}`;
  }
  const first = text.indexOf(change.before);
  if (first < 0 || text.indexOf(change.before, first + 1) >= 0) return null;
  return text.slice(0, first) + change.after + text.slice(first + change.before.length);
}

/** Vale para esta tarefa? `all` vale para todo agente; o resto só para o agente da revisão, e `product`/`category` só no produto/categoria certos. */
function inScope(revision: AppliedRevision, agent: string, ctx: OverlayContext): boolean {
  if (revision.scope === 'all') return true;
  if (revision.agent !== agent) return false;
  if (revision.scope === 'agent') return true;
  if (revision.scope === 'product')
    return ctx.productId !== null && revision.scopeRef === ctx.productId;
  if (revision.scope === 'category')
    return ctx.category !== null && revision.scopeRef === ctx.category;
  return false;
}

/**
 * Aplica a camada sobre a base (função pura: o banco e o disco chegam pelos argumentos). `readFile` lê, a partir da raiz do repositório, um
 * arquivo revisado que não está no prompt (um arquivo de categoria); `null` = não existe, e a revisão que o toca é pulada.
 */
export function composePrompt(
  base: AssembledPrompt,
  applied: readonly AppliedRevision[],
  ctx: OverlayContext,
  readFile: (path: string) => string | null,
): ComposedPrompt {
  const texts = new Map<string, string>(base.sources.map((s) => [s.path, s.text]));
  const inPrompt = new Set(texts.keys());
  const used: AppliedRevision[] = [];
  const skipped: SkippedRevision[] = [];

  for (const revision of applied) {
    if (!inScope(revision, base.agent, ctx)) continue;
    const parsed = AgentRevision.safeParse(revision.content);
    if (!parsed.success) {
      skipped.push({
        revisionId: revision.id,
        reason: 'o conteúdo não passa no contrato AgentRevision',
      });
      continue;
    }
    const content = parsed.data;
    if (content.kind !== 'lesson' && content.kind !== 'edit') continue; // criar e desativar não mudam o texto de um agente existente
    const draft = new Map(texts);
    let problem: string | null = null;
    for (const change of content.changes) {
      problem =
        revisionPathProblem(change.path) ??
        revisionTextProblem(change.before) ??
        revisionTextProblem(change.after);
      if (problem) break;
      let current = draft.get(change.path);
      if (current === undefined) {
        const raw = readFile(change.path);
        if (raw === null) {
          problem = `${change.path}: o arquivo não existe`;
          break;
        }
        current = knowledgeText(raw);
      }
      const next = applyChange(current, change);
      if (next === null) {
        problem = `${change.path}: o trecho "before" não aparece exatamente uma vez (a base mudou?)`;
        break;
      }
      draft.set(change.path, next);
    }
    if (problem) {
      skipped.push({ revisionId: revision.id, reason: problem });
      continue;
    }
    for (const [path, text] of draft) texts.set(path, text);
    used.push(revision);
  }

  if (used.length === 0) return { ...baseOnly(base), skipped };

  const sources: PromptSource[] = base.sources.map((s) => ({
    ...s,
    text: texts.get(s.path) ?? s.text,
  }));
  const text = renderPrompt(base.agent, base.name, sources);
  const layerHash = sha256(used.map((r) => `${r.id}:${r.contentHash}`).join('\n'));
  const files = new Map([...texts].filter(([path]) => !inPrompt.has(path)));
  return {
    ...base,
    text,
    hash: sha256(`base:${base.hash}\nlayer:${layerHash}`),
    sources,
    baseHash: base.hash,
    layerHash,
    revisions: used.map((r) => r.id),
    skipped,
    files,
  };
}

/** As revisões aplicadas que podem valer para o agente (as dele e as de escopo `all`), na ordem em que o dono as aplicou. */
export async function readAppliedRevisions(
  db: Queryable,
  agent: string,
): Promise<AppliedRevision[]> {
  const { rows } = await db.query<{
    id: string;
    agent: string;
    scope: string;
    scope_ref: string | null;
    content_hash: string;
    content: unknown;
  }>(
    `SELECT r.id, r.agent, r.scope, r.scope_ref, r.content_hash, r.content
       FROM agent_revisions r
       JOIN agent_revision_decisions d ON d.revision_id = r.id AND d.decision = 'applied'
      WHERE r.kind IN ('lesson', 'edit') AND (r.agent = $1 OR r.scope = 'all')
      ORDER BY d.decided_at, d.id`,
    [agent],
  );
  return rows.map((r) => ({
    id: r.id,
    agent: r.agent,
    scope: r.scope,
    scopeRef: r.scope_ref,
    contentHash: r.content_hash,
    content: r.content,
  }));
}

export interface PromptOverlayOptions {
  /** `AGENT_OVERLAY` (configuração): `off` = só a base, sem ler o banco. */
  mode: AgentOverlayMode;
  /** Raiz do repositório (os testes apontam para um sandbox). */
  root?: string;
}

/** O carregador que o runtime chama a cada tarefa: lê a camada no banco e a aplica sobre a base do agente. */
export class PromptOverlay {
  readonly mode: AgentOverlayMode;
  readonly #root: string | undefined;

  constructor(options: PromptOverlayOptions) {
    this.mode = options.mode;
    this.#root = options.root;
  }

  async compose(
    db: Queryable,
    base: AssembledPrompt,
    task: { productId: string | null },
  ): Promise<ComposedPrompt> {
    if (this.mode === 'off') return baseOnly(base);
    const applied = await readAppliedRevisions(db, base.agent);
    if (applied.length === 0) return baseOnly(base);
    const root = this.#root ?? resourceRoot();
    const category = task.productId ? await resolveCategory(db, task.productId, root) : null;
    return composePrompt(base, applied, { productId: task.productId, category }, (path) => {
      const full = `${root}/${path}`;
      return existsSync(full) ? readFileSync(full, 'utf8') : null;
    });
  }
}

/** A categoria do produto como o `get_category_rules` a resolve (o arquivo de `knowledge/categories` que mais combina), ou `null`. */
export async function resolveCategory(
  db: Queryable,
  productId: string,
  root: string = resourceRoot(),
): Promise<string | null> {
  const { rows } = await db.query<{ category: string | null }>(
    'SELECT category FROM products WHERE id = $1',
    [productId],
  );
  const category = rows[0]?.category ?? null;
  if (!category) return null;
  const dir = `${root}/knowledge/categories`;
  if (!existsSync(dir)) return null;
  const available = readdirSync(dir)
    .filter((f) => f.endsWith('.md'))
    .map((f) => f.slice(0, -3));
  return matchCategory(category, available)?.slug ?? null;
}
