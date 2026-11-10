/**
 * `AgentRevision` e `BuildRequest`: o que o Instrutor devolve (M11; ADR-049; IMPLEMENTATION.md §8.8; ROADMAP T-1101).
 *
 * Uma revisão muda SÓ TEXTO de prompt, skill ou conhecimento: os arquivos de `.claude/agents/`, `.claude/skills/<nome>/SKILL.md` e os `.md` de
 * `knowledge/`. O contrato não tem campo para ferramenta, modelo, turnos, teto em dólares nem credencial (é `strictObject`: campo desconhecido é
 * erro), e recusa texto que imite o frontmatter de um agente (`model:`, `tools:`, `skills:`…) ou que cite uma variável de credencial. Esses
 * parâmetros moram no código e na configuração (`agents/settings.ts`, `tools/registry.ts`), e o carregador (T-1103) nunca os lê da camada.
 *
 * O que é política, teto, invariante ou parâmetro operacional (`knowledge/policies/`, `knowledge/ops/`, `knowledge/playbooks/`, `docs/rules/`)
 * não é texto de agente: um pedido sobre isso vira `BuildRequest` para o agente de código (ADR-049 §8). O Instrutor também não muda o próprio
 * papel: o A10 não é alvo de revisão e o arquivo dele não é caminho revisável.
 *
 * As chaves seguem o padrão dos contratos de agente (snake_case; tudo obrigatório, o que pode faltar é `null`).
 */
import { z } from 'zod';
import { AGENT_IDS, Uuid } from '../primitives';

const strict = z.strictObject;

/**
 * Agente criado pela tela (T-1109): `U01` a `U99` ("U" de usuário; o código escolhe o número ao gravar a proposta). Os agentes do pacote são
 * `A0` a `A9`. O Instrutor (`A10`) está em `AGENT_IDS` desde o T-1104, mas não é alvo de revisão (ADR-049 §8). O Research (`A11`, ADR-057) é alvo como os demais.
 */
export const CUSTOM_AGENT_ID = /^U(0[1-9]|[1-9][0-9])$/;
export const CustomAgentId = z.string().regex(CUSTOM_AGENT_ID, 'agente criado: U01 a U99');
/** Os agentes do pacote que a camada pode mudar: todos menos o Instrutor (`A10`, ADR-049 §8). */
export const PackageRevisableAgentId = z.enum(AGENT_IDS).exclude(['A10']);
export const RevisableAgentId = z.union([PackageRevisableAgentId, CustomAgentId]);
export type RevisableAgentId = z.infer<typeof RevisableAgentId>;

/**
 * `enable` (T-1109) é a inversa de um `disable`: reativa o agente, sem texto, e só nasce do "Reativar" da tela (o aplicador a grava, como a
 * inversa de um "desfazer"); o Instrutor nunca a propõe.
 */
export const AGENT_REVISION_KINDS = ['lesson', 'edit', 'create', 'disable', 'enable'] as const;
export const AgentRevisionKind = z.enum(AGENT_REVISION_KINDS);
export type AgentRevisionKind = z.infer<typeof AgentRevisionKind>;

/** `product`: só nas tarefas deste produto; `category`: só nos produtos desta categoria; `agent`: em toda tarefa do agente; `all`: em todo agente que carrega o arquivo. */
export const AGENT_REVISION_SCOPES = ['product', 'category', 'agent', 'all'] as const;
export const AgentRevisionScope = z.enum(AGENT_REVISION_SCOPES);
export type AgentRevisionScope = z.infer<typeof AgentRevisionScope>;

/** Os contratos genéricos que um agente criado pela tela pode devolver (ADR-049 §7). */
export const GENERIC_OUTPUT_CONTRACTS = ['AgentNote', 'AgentProposal'] as const;

/** Categoria de produto: o nome do arquivo de `knowledge/categories/` (`beauty-personal-care`). */
export const CategorySlug = z.string().regex(/^[a-z0-9][a-z0-9-]{1,60}$/, 'categoria inválida');

/**
 * Os únicos arquivos que a camada pode mudar: o corpo de um agente, o `SKILL.md` de uma skill e um `.md` de conhecimento. Caminho relativo à raiz
 * do repositório, sem `..` e sem barra inicial. YAML de `knowledge/` é parâmetro lido por código (ofertas, calendário, limites), não texto.
 */
export const REVISABLE_PATH =
  /^(?:\.claude\/agents\/[a-z0-9][a-z0-9-]*\.md|\.claude\/skills\/[a-z0-9][a-z0-9-]*\/SKILL\.md|knowledge\/(?:[a-z0-9][a-z0-9_-]*\/)*[a-z0-9][a-z0-9_-]*\.md)$/;

/**
 * Caminhos que nunca entram na camada, mesmo que a forma bata: política, parâmetros e playbooks são código e configuração; regras invioláveis são do
 * agente de código; o Instrutor não reescreve o próprio papel (ADR-049 §8). Um pedido sobre eles vira `BuildRequest`.
 */
export const FORBIDDEN_REVISION_PREFIXES = [
  'knowledge/policies/',
  'knowledge/ops/',
  'knowledge/playbooks/',
  'docs/rules/',
  '.claude/agents/a10-',
] as const;

/** Por que um caminho não pode ser revisado pela camada, ou `null` se pode. O carregador repete esta conferência (defesa em profundidade). */
export function revisionPathProblem(path: string): string | null {
  const forbidden = FORBIDDEN_REVISION_PREFIXES.find((prefix) => path.startsWith(prefix));
  if (forbidden) {
    return `${path}: ${forbidden} não é texto de agente; o pedido vira BuildRequest (ADR-049 §8)`;
  }
  if (path.includes('..') || !REVISABLE_PATH.test(path)) {
    return `${path}: só .claude/agents/*.md, .claude/skills/*/SKILL.md e knowledge/**/*.md podem mudar pela camada`;
  }
  return null;
}

/**
 * Linha que imita o frontmatter de um agente ou um parâmetro de execução (as chaves do frontmatter são minúsculas): a camada não muda ferramenta,
 * modelo, turnos, teto nem skills. Um `---` só conta no começo do texto, onde abriria um frontmatter; no meio é uma linha horizontal do Markdown.
 */
const SETTING_LINE =
  /^[ \t]*(?:model|tools|allowed[-_]?[tT]ools|disallowed[-_]?[tT]ools|mcp[-_]?[sS]ervers|max[-_]?[tT]urns|max[-_]?[bB]udget[-_A-Za-z]*|permission[-_]?[mM]ode|skills|setting[-_]?[sS]ources)[ \t]*:/m;
const FRONTMATTER_OPEN = /^[ \t]*---[ \t]*(?:\r?\n|$)/;
/** Nome de variável de credencial (`SHOPIFY_TOKEN_WRITE`, `ANTHROPIC_API_KEY`) ou chave com cara de segredo: nunca entra em texto de agente (INV-001, INV-008). */
const CREDENTIAL_TEXT =
  /\b[A-Z][A-Z0-9]*_(?:[A-Z0-9]+_)*(?:WRITE|TOKEN|SECRET|PASSWORD|API_KEY|KEY)\b|\bsk-[A-Za-z0-9_-]{8,}/;

/** Por que um trecho de texto não pode entrar na camada, ou `null`. */
export function revisionTextProblem(text: string): string | null {
  if (SETTING_LINE.test(text) || FRONTMATTER_OPEN.test(text)) {
    return 'o texto imita o frontmatter ou um parâmetro de execução (modelo, ferramentas, turnos, teto, skills): isso é código, não camada';
  }
  if (CREDENTIAL_TEXT.test(text)) return 'o texto cita uma credencial: nunca entra no prompt';
  return null;
}

const RevisionPath = z
  .string()
  .min(1)
  .max(200)
  .superRefine((path, ctx) => {
    const problem = revisionPathProblem(path);
    if (problem) ctx.addIssue({ code: 'custom', message: problem });
  });

const RevisionText = (max: number) =>
  z
    .string()
    .max(max)
    .superRefine((text, ctx) => {
      const problem = revisionTextProblem(text);
      if (problem) ctx.addIssue({ code: 'custom', message: problem });
    });

/**
 * Uma mudança de texto num arquivo. `before` é o trecho EXATO de hoje (precisa aparecer uma vez só no arquivo); `before` vazio acrescenta `after` ao
 * fim do arquivo (ou, num `create`, é o arquivo inteiro do agente novo). `after` vazio remove o trecho.
 */
export const RevisionChange = strict({
  path: RevisionPath,
  before: RevisionText(4_000),
  after: RevisionText(4_000),
});
export type RevisionChange = z.infer<typeof RevisionChange>;

/** O caso de regressão (ADR-049 §5): a entrada e o erro que não pode voltar. Vai para `agent_eval_cases` quando o dono aplica a lição. */
export const RevisionTestCase = strict({
  input: z.string().min(1).max(2_000),
  /** O erro, em uma frase: o que a saída NÃO pode trazer. */
  must_not: z.string().min(1).max(600),
  /** Como fica certo, em uma frase. */
  expected: z.string().min(1).max(600),
});
export type RevisionTestCase = z.infer<typeof RevisionTestCase>;

/** Só num `create`: o agente novo. Ferramentas, modelo e teto NÃO vêm daqui: são as de leitura do catálogo, escolhidas por código (T-1109). */
export const NewAgent = strict({
  /** O nome do arquivo (`price-watcher` → `.claude/agents/price-watcher.md`); não pode imitar um agente do pacote (`a3-…`). */
  slug: z
    .string()
    .regex(/^[a-z][a-z0-9-]{2,40}$/, 'slug inválido')
    .refine((slug) => !/^a[0-9]+-/.test(slug), 'o prefixo aN- é dos agentes do pacote'),
  name: z.string().min(1).max(80),
  output_contract: z.enum(GENERIC_OUTPUT_CONTRACTS),
});
export type NewAgent = z.infer<typeof NewAgent>;

export const AgentRevision = strict({
  /** O agente que muda. `null` só num `create`: o número (`U01`…) é escolhido pelo código ao gravar. */
  agent: RevisableAgentId.nullable(),
  kind: AgentRevisionKind,
  scope: AgentRevisionScope,
  /** O id do produto (`product`) ou a categoria (`category`); `null` nos outros escopos. */
  scope_ref: z.string().min(1).max(64).nullable(),
  /** A lição em uma frase (obrigatória numa `lesson`). */
  rule: z.string().min(1).max(300).nullable(),
  changes: z.array(RevisionChange).max(10),
  test_case: RevisionTestCase.nullable(),
  new_agent: NewAgent.nullable(),
  /** A queixa do dono que originou a revisão (`owner_feedback.id`), ou `null` (pedido de mudança, ou lição de experimento do A8). */
  feedback_id: Uuid.nullable(),
  /** Em português, curto, para o cartão "Aprender isto?": o que muda e por quê. */
  owner_summary: z.string().min(1).max(400),
}).superRefine((r, ctx) => {
  const issue = (path: string, message: string) =>
    ctx.addIssue({ code: 'custom', path: [path], message });

  if (r.scope === 'product' && !Uuid.safeParse(r.scope_ref).success) {
    issue('scope_ref', 'escopo product exige o id do produto');
  }
  if (r.scope === 'category' && !CategorySlug.safeParse(r.scope_ref).success) {
    issue('scope_ref', 'escopo category exige a categoria');
  }
  if ((r.scope === 'agent' || r.scope === 'all') && r.scope_ref !== null) {
    issue('scope_ref', `escopo ${r.scope} não tem referência`);
  }
  if ((r.kind === 'create') !== (r.new_agent !== null)) {
    issue('new_agent', 'new_agent existe só num create');
  }
  if ((r.kind === 'create') !== (r.agent === null)) {
    issue('agent', 'só um create vem sem agente (o código escolhe o número)');
  }

  switch (r.kind) {
    case 'lesson':
      if (r.changes.length === 0) issue('changes', 'uma lição muda ao menos um trecho');
      if (r.test_case === null) issue('test_case', 'uma lição traz o caso de teste');
      if (r.rule === null) issue('rule', 'uma lição traz a regra em uma frase');
      break;
    case 'edit':
      if (r.changes.length === 0) issue('changes', 'uma edição muda ao menos um trecho');
      break;
    case 'create': {
      if (r.scope !== 'agent') issue('scope', 'criar um agente tem escopo agent');
      if (r.changes.some((c) => c.before !== '')) {
        issue('changes', 'criar um agente só escreve arquivos novos (before vazio)');
      }
      const file = r.new_agent ? `.claude/agents/${r.new_agent.slug}.md` : null;
      if (!r.changes.some((c) => c.path === file)) {
        issue('changes', `criar um agente escreve ${file ?? 'o arquivo dele'}`);
      }
      break;
    }
    case 'disable':
    case 'enable':
      if (r.scope !== 'agent') issue('scope', `${r.kind} tem escopo agent`);
      if (r.changes.length > 0)
        issue('changes', 'desativar e reativar não mudam texto (nada se apaga)');
      if (r.test_case !== null) issue('test_case', 'desativar e reativar não têm caso de teste');
      if (r.rule !== null) issue('rule', 'desativar e reativar não são lição');
      break;
  }
});
export type AgentRevision = z.infer<typeof AgentRevision>;

// --- BuildRequest -----------------------------------------------------------------------------------------------

/** O que falta em código para atender o pedido: a tela não cria nada disso (ADR-049 §7 e §8). */
export const BUILD_REQUEST_NEEDS = [
  'tool',
  'integration',
  'playbook_step',
  'contract',
  'policy',
  'limit',
  'invariant',
  'other',
] as const;

/** De onde veio: um pedido de mudança do dono, uma queixa ("Reportar falha") ou uma revisão que o contrato recusou (caminho proibido). */
export const BUILD_REQUEST_ORIGINS = ['change_request', 'feedback', 'refused_revision'] as const;

export const BuildRequest = strict({
  /** O agente envolvido, ou `null` (um agente novo que precisa de ferramenta, uma regra geral). */
  agent: z.union([RevisableAgentId, z.literal('A10')]).nullable(),
  origin: z.enum(BUILD_REQUEST_ORIGINS),
  title: z.string().min(1).max(120),
  missing: z
    .array(strict({ kind: z.enum(BUILD_REQUEST_NEEDS), description: z.string().min(1).max(600) }))
    .min(1)
    .max(10),
  /** O pedido do dono, como ele disse (texto ou transcrição): o agente de código lê como pedido, não como código. */
  owner_request: z.string().min(1).max(2_000),
  feedback_id: Uuid.nullable(),
  /** Em português, curto: o que o dono pediu, por que a tela não faz e o que acontece agora. */
  owner_summary: z.string().min(1).max(400),
});
export type BuildRequest = z.infer<typeof BuildRequest>;
