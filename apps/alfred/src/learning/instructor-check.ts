/**
 * As regras de domínio da saída do Instrutor (A10; M11; ADR-049 §2, §7 e §8; ROADMAP T-1104), além do contrato (INV-005).
 *
 * O contrato `AgentRevision` já recusa caminho proibido (política, parâmetros, playbooks, regras, o próprio Instrutor), linha de frontmatter
 * e nome de credencial. Aqui se confere o que só o contexto da tarefa sabe, em duas classes:
 *
 *  - INVÁLIDO (a tarefa termina `invalid_output`): a revisão é de outro agente, de outra queixa, de outro produto ou categoria; muda um arquivo
 *    que o agente não carrega; o trecho `before` não aparece exatamente uma vez no texto de hoje; o tipo não serve ao pedido.
 *  - FORA DA CAMADA (vira `BuildRequest`, origem `refused_revision`): o texto mexe em política, teto, invariante, ferramenta, modelo ou credencial
 *    (ADR-049 §8). Isso é código, nunca camada; o dono fica sabendo que foi para o agente de código.
 *
 * Função pura: o runtime entrega o contexto (os arquivos do agente com a camada de hoje) e grava o resultado.
 */
import {
  AgentRevision,
  InstructorOutput,
  revisionPathProblem,
  revisionTextProblem,
  type BuildRequest,
} from '@homefy/contracts/agents';
import { applyChange } from '../agents/overlay';

export type BuildNeed = BuildRequest['missing'][number];

export interface InstructorCheckContext {
  mode: 'lesson' | 'change_request';
  /** O agente a ensinar ou mudar. */
  agent: string;
  feedbackId: string | null;
  productId: string | null;
  /** A categoria do produto (o arquivo de `knowledge/categories/`), quando há. */
  category: string | null;
  /** O texto de hoje (base + camada) de cada arquivo que o agente carrega, mais o da categoria do produto. */
  files: ReadonlyMap<string, string>;
  /** O que o dono disse (queixa, pedido ou ajuste): vai no `owner_request` de um pedido de construção. */
  ownerText: string;
}

export type InstructorVerdict =
  | { kind: 'ok'; output: InstructorOutput }
  /** A revisão tocava o que não é texto de agente: o runtime grava o pedido de construção no lugar dela. */
  | { kind: 'converted'; output: InstructorOutput; needs: BuildNeed[] }
  | { kind: 'invalid'; problems: string[] };

/** O que não é texto de agente, pelo que o texto diz (ADR-049 §8). Cada padrão é estreito de propósito: uma regra de redação comum passa. */
const TOPICS: readonly { kind: BuildNeed['kind']; pattern: RegExp; description: string }[] = [
  {
    kind: 'invariant',
    pattern: /\bINV-\d{3}\b|\binvariant(?:e|es|s)?\b/i,
    description: 'uma regra inviolável (invariante)',
  },
  {
    kind: 'policy',
    pattern:
      /\bPOL-[A-Z]+-\d{3}\b|\bmotor de pol[ií]ticas\b|\bpolicy engine\b|\bautonomy level\b|\bn[ií]vel de autonomia\b|\bkill ?switch\b|\bauto[- ]?approv/i,
    description: 'a política ou o nível de autonomia',
  },
  {
    kind: 'limit',
    pattern:
      /\b(?:teto|tetos|ceiling|cap|caps|budget|or[cç]amento|verba|spend|gasto)\b[^.\n]{0,40}?(?:US\$|\$|\d)|\b(?:limit|limite)\b[^.\n]{0,30}?(?:US\$|\$|USD|d[oó]lar|cents|centavos)|\bmax[_ -]?turns\b/i,
    description: 'um teto de dinheiro ou um limite de execução',
  },
  {
    kind: 'tool',
    pattern:
      /\byou (?:may|can) (?:now )?(?:use|call)\b|\bpode (?:agora )?(?:usar|chamar)\b|\bnew tool\b|\bnova ferramenta\b|\b(?:dis)?allowed ?tools\b|\bmcp__|\bWebFetch\b|\bWebSearch\b/i,
    description: 'as ferramentas do agente',
  },
  {
    kind: 'other',
    pattern: /\b(?:opus|sonnet|haiku|claude-[a-z0-9.-]+|gpt-?\d[a-z0-9.-]*)\b/i,
    description: 'o modelo do agente',
  },
  {
    kind: 'other',
    pattern:
      /\b(?:credencia(?:l|is)|credentials?|api[ _-]?keys?|passwords?|senhas?|secrets?|segredos?)\b/i,
    description: 'uma credencial',
  },
];

/** O que um texto pede que não é camada (vazio = nada). */
export function forbiddenTopics(text: string): BuildNeed[] {
  return TOPICS.filter((t) => t.pattern.test(text)).map((t) => ({
    kind: t.kind,
    description: `O pedido mexe em ${t.description}: isso é código e configuração, não texto de agente.`,
  }));
}

/** O caminho proibido (ou o texto recusado) de uma revisão que o contrato não aceitou, traduzido no que falta em código. */
function refusedChanges(raw: unknown): BuildNeed[] {
  if (typeof raw !== 'object' || raw === null) return [];
  const revision = (raw as { revision?: unknown }).revision;
  if (typeof revision !== 'object' || revision === null) return [];
  const changes = (revision as { changes?: unknown }).changes;
  if (!Array.isArray(changes)) return [];
  const needs: BuildNeed[] = [];
  for (const change of changes as unknown[]) {
    if (typeof change !== 'object' || change === null) continue;
    const { path, before, after } = change as { path?: unknown; before?: unknown; after?: unknown };
    if (typeof path === 'string' && revisionPathProblem(path) && pathKind(path)) {
      needs.push({
        kind: pathKind(path) as BuildNeed['kind'],
        description: `${path} não é texto de agente: muda por código, com teste.`,
      });
    }
    for (const text of [before, after]) {
      if (typeof text !== 'string') continue;
      const problem = revisionTextProblem(text);
      if (problem) needs.push({ kind: 'other', description: problem.slice(0, 600) });
      needs.push(...forbiddenTopics(text));
    }
  }
  return needs;
}

/** Que tipo de construção um caminho proibido pede (`null`: o caminho só tem forma errada, não é proibido). */
function pathKind(path: string): BuildNeed['kind'] | null {
  if (path.startsWith('knowledge/policies/')) return 'policy';
  if (path.startsWith('knowledge/ops/')) return 'limit';
  if (path.startsWith('knowledge/playbooks/')) return 'playbook_step';
  if (path.startsWith('docs/rules/')) return 'invariant';
  if (path.startsWith('.claude/agents/a10-')) return 'other';
  return null;
}

/** Uma lista sem repetição (pela descrição), no máximo 10 (o contrato). */
const uniqueNeeds = (needs: readonly BuildNeed[]): BuildNeed[] => {
  const seen = new Set<string>();
  return needs.filter((n) => !seen.has(n.description) && seen.add(n.description)).slice(0, 10);
};

const LABEL: Readonly<Record<BuildNeed['kind'], string>> = {
  tool: 'ferramenta',
  integration: 'integração',
  playbook_step: 'passo de playbook',
  contract: 'contrato',
  policy: 'política',
  limit: 'teto ou limite',
  invariant: 'regra inviolável',
  other: 'modelo, credencial ou o papel do Instrutor',
};

function buildRequestOf(ctx: InstructorCheckContext, needs: BuildNeed[]): InstructorOutput {
  const kinds = [...new Set(needs.map((n) => LABEL[n.kind]))];
  return {
    outcome: 'build_request',
    revision: null,
    build_request: {
      agent: ctx.agent as never,
      origin: 'refused_revision',
      title: `Pedido fora da camada de texto: ${kinds.join(', ')}`.slice(0, 120),
      missing: needs,
      owner_request: ctx.ownerText.slice(0, 2_000),
      feedback_id: ctx.feedbackId,
      owner_summary:
        `Isso mexe em ${kinds.join(', ')}: não é texto de agente. Virou pedido para o agente de código; nada mudou.`.slice(
          0,
          400,
        ),
    },
  };
}

/** Julga a saída crua do Instrutor no contexto da tarefa. */
export function judgeInstructorOutput(
  raw: unknown,
  ctx: InstructorCheckContext,
): InstructorVerdict {
  const parsed = InstructorOutput.safeParse(raw);
  if (!parsed.success) {
    // O contrato recusou um caminho proibido ou um texto de parâmetro: o pedido era de código.
    const needs = uniqueNeeds(refusedChanges(raw));
    if (needs.length > 0) {
      return { kind: 'converted', output: buildRequestOf(ctx, needs), needs };
    }
    return {
      kind: 'invalid',
      problems: parsed.error.issues
        .slice(0, 6)
        .map((i) => `${i.path.join('.') || '(raiz)'}: ${i.message}`),
    };
  }
  const output = parsed.data;
  const problems: string[] = [];

  if (output.outcome === 'build_request') {
    const request = output.build_request;
    if (request.agent !== null && request.agent !== ctx.agent) {
      problems.push(`build_request.agent: o pedido é sobre ${ctx.agent}, não ${request.agent}`);
    }
    if (request.feedback_id !== ctx.feedbackId) {
      problems.push(`build_request.feedback_id: use ${ctx.feedbackId ?? 'null'}`);
    }
    const origin = ctx.mode === 'lesson' ? 'feedback' : 'change_request';
    if (request.origin !== origin && request.origin !== 'refused_revision') {
      problems.push(`build_request.origin: use "${origin}"`);
    }
    return problems.length > 0 ? { kind: 'invalid', problems } : { kind: 'ok', output };
  }

  const revision = output.revision;
  if (revision.agent !== ctx.agent) {
    problems.push(`revision.agent: a revisão é do ${ctx.agent}, não do ${String(revision.agent)}`);
  }
  if (ctx.mode === 'lesson' && revision.kind !== 'lesson') {
    problems.push('revision.kind: uma queixa aprovada vira "lesson"');
  }
  if (ctx.mode === 'change_request' && revision.kind !== 'edit') {
    problems.push(
      revision.kind === 'create' || revision.kind === 'disable'
        ? 'revision.kind: criar e desativar agentes pela tela chegam no T-1109; aqui, só "edit" ou um BuildRequest'
        : 'revision.kind: um pedido de mudança vira "edit"',
    );
  }
  if (revision.feedback_id !== ctx.feedbackId) {
    problems.push(`revision.feedback_id: use ${ctx.feedbackId ?? 'null'}`);
  }
  if (revision.scope === 'product' && revision.scope_ref !== ctx.productId) {
    problems.push(
      ctx.productId
        ? `revision.scope_ref: o produto da queixa é ${ctx.productId}`
        : 'revision.scope: a entrega não é de um produto; use agent ou all',
    );
  }
  if (revision.scope === 'category' && revision.scope_ref !== ctx.category) {
    problems.push(
      ctx.category
        ? `revision.scope_ref: a categoria do produto é ${ctx.category}`
        : 'revision.scope: o produto não tem categoria conhecida; use product ou agent',
    );
  }

  // Cada trecho muda um arquivo que o agente carrega, e o `before` aparece uma vez no texto de hoje (na ordem das mudanças).
  const draft = new Map(ctx.files);
  revision.changes.forEach((change, i) => {
    const current = draft.get(change.path);
    if (current === undefined) {
      problems.push(
        `revision.changes.${i}.path: ${change.path} não é um arquivo que o ${ctx.agent} carrega (veja get_agent_files)`,
      );
      return;
    }
    const next = applyChange(current, change);
    if (next === null) {
      problems.push(
        `revision.changes.${i}.before: o trecho não aparece exatamente uma vez em ${change.path}; copie o texto de get_agent_files`,
      );
      return;
    }
    draft.set(change.path, next);
  });
  if (problems.length > 0) return { kind: 'invalid', problems };

  // O que não é texto de agente vira pedido de construção (ADR-049 §8): nada disso entra na camada.
  const needs = uniqueNeeds([
    ...forbiddenTopics(revision.rule ?? ''),
    ...revision.changes.flatMap((c) => forbiddenTopics(c.after)),
  ]);
  if (needs.length > 0) {
    return { kind: 'converted', output: buildRequestOf(ctx, needs), needs };
  }
  // Defesa em profundidade: o que sai daqui passa de novo no contrato da revisão.
  AgentRevision.parse(revision);
  return { kind: 'ok', output };
}
