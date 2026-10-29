/**
 * O avaliador de regressão (M11; ADR-049 §5; IMPLEMENTATION §8.8; ROADMAP T-1107): antes de aplicar uma revisão, os casos de teste do agente
 * (`agent_eval_cases`, gravados quando o dono aplicou cada lição) rodam com o prompt NOVO (a base + as revisões aplicadas + a candidata). Se um
 * caso antigo voltaria a falhar, a revisão não é aplicada (o padrão é parar, INV-011) e o dono fica sabendo qual caso.
 *
 * Quem julga cada caso é uma porta (`CaseJudge`), como o runner dos agentes:
 *  - `StaticCaseJudge` (o padrão do caminho de aplicação, sem modelo e sem custo): o caso passa se o texto que a lição dele acrescentou ao
 *    prompt (o `after` das mudanças dela) continua no prompt montado. É o que pega a regressão que a camada pode causar: uma edição posterior
 *    que apaga ou reescreve a regra aprendida, ou uma base que mudou por baixo e fez a lição antiga ficar de fora.
 *  - `ModelCaseJudge` (`eval-command.ts`): o modelo de verdade responde ao caso com o prompt novo, e um segundo olhar confere o `must_not`.
 *    Só roda no comando `alfred eval` (precisa da chave da Anthropic); nunca na CI nem nos testes (INV-013).
 */
import { AgentRevision } from '@homefy/contracts/agents';
import type { Queryable } from '@homefy/db';
import {
  composePrompt,
  readAppliedRevisions,
  type AppliedRevision,
  type ComposedPrompt,
} from '../agents/overlay';
import type { AssembledPrompt } from '../agents/prompts';

export interface EvalCase {
  id: string;
  agent: string;
  revisionId: string;
  input: string;
  mustNot: string;
  expected: string;
  /** O escopo da lição que gravou o caso: o prompt é montado no mesmo contexto (o produto, a categoria). */
  scope: string;
  scopeRef: string | null;
  /** O texto que a lição acrescentou (o `after` não vazio de cada mudança): o que o juiz estático procura no prompt. */
  guards: string[];
}

export interface CaseVerdict {
  passed: boolean;
  /** Em português, curto: por que falhou (ou "ok"). */
  detail: string;
}

export interface CaseJudge {
  readonly mode: 'static' | 'model';
  judge(prompt: ComposedPrompt, testCase: EvalCase): Promise<CaseVerdict>;
}

/** O juiz sem modelo: a regra aprendida continua no prompt montado (no texto ou num arquivo que chega por ferramenta). */
export class StaticCaseJudge implements CaseJudge {
  readonly mode = 'static' as const;

  async judge(prompt: ComposedPrompt, testCase: EvalCase): Promise<CaseVerdict> {
    const texts = [prompt.text, ...prompt.files.values()];
    const missing = testCase.guards.find((guard) => !texts.some((text) => text.includes(guard)));
    return missing === undefined
      ? { passed: true, detail: 'ok' }
      : { passed: false, detail: 'a regra aprendida não está mais no prompt' };
  }
}

/** O texto que uma revisão põe no prompt (o que o juiz estático procura). */
export const guardsOf = (revision: AgentRevision): string[] =>
  revision.changes.map((c) => c.after.trim()).filter((after) => after.length > 0);

/** Os casos que valem para o agente: os das lições aplicadas que nenhuma revisão aplicada desfez (e a que a candidata desfaz, se for um "desfazer"). */
export async function activeEvalCases(
  db: Queryable,
  agent: string,
  ignoreRevision: string | null,
): Promise<EvalCase[]> {
  const { rows } = await db.query<{
    id: string;
    agent: string;
    revision_id: string;
    input: string;
    must_not: string;
    expected: string;
    scope: string;
    scope_ref: string | null;
    content: unknown;
  }>(
    `SELECT c.id, c.agent, c.revision_id, c.input, c.must_not, c.expected, r.scope, r.scope_ref, r.content
       FROM agent_eval_cases c
       JOIN agent_revisions r ON r.id = c.revision_id
      WHERE c.agent = $1
        AND NOT EXISTS (
          SELECT 1 FROM agent_revisions u
            JOIN agent_revision_decisions d ON d.revision_id = u.id AND d.decision = 'applied'
           WHERE u.reverts_revision_id = c.revision_id)
      ORDER BY c.created_at, c.id`,
    [agent],
  );
  return rows
    .filter((r) => r.revision_id !== ignoreRevision)
    .flatMap((r) => {
      const parsed = AgentRevision.safeParse(r.content);
      return parsed.success
        ? [
            {
              id: r.id,
              agent: r.agent,
              revisionId: r.revision_id,
              input: r.input,
              mustNot: r.must_not,
              expected: r.expected,
              scope: r.scope,
              scopeRef: r.scope_ref,
              guards: guardsOf(parsed.data),
            },
          ]
        : [];
    });
}

export interface Candidate {
  id: string;
  agent: string;
  contentHash: string;
  content: AgentRevision;
  /** A revisão que esta desfaz (um "desfazer"), ou `null`. */
  revertsRevisionId: string | null;
}

export type Evaluation =
  | { ok: true; ran: number }
  /** `own`: o caso da própria lição falha (a revisão não se aplica mais ao texto de hoje). */
  | { ok: false; ran: number; failed: EvalCase; detail: string; own: boolean };

/**
 * Roda os casos do agente com a camada nova. `readFile` lê, a partir da raiz, um arquivo revisado que não está no prompt (o da categoria).
 * A candidata entra por último na camada, como entraria ao ser aplicada agora.
 */
export async function evaluateCandidate(
  db: Queryable,
  base: AssembledPrompt,
  candidate: Candidate,
  judge: CaseJudge,
  readFile: (path: string) => string | null,
): Promise<Evaluation> {
  const applied = await readAppliedRevisions(db, candidate.agent);
  const layer: AppliedRevision[] = [
    ...applied,
    {
      id: candidate.id,
      agent: candidate.agent,
      scope: candidate.content.scope,
      scopeRef: candidate.content.scope_ref,
      contentHash: candidate.contentHash,
      content: candidate.content,
    },
  ];
  const cases = await activeEvalCases(db, candidate.agent, candidate.revertsRevisionId);
  const content = candidate.content;
  // O caso da própria revisão: ela precisa entrar inteira no prompt de hoje (senão aplicá-la não muda nada) e, numa lição, a regra precisa
  // estar lá. Uma edição sem caso de teste ganha um caso só com a conferência de que entra.
  const own: EvalCase = {
    id: candidate.id,
    agent: candidate.agent,
    revisionId: candidate.id,
    input: content.test_case?.input ?? content.owner_summary,
    mustNot: content.test_case?.must_not ?? 'a mudança não entra no texto de hoje',
    expected: content.test_case?.expected ?? content.owner_summary,
    scope: content.scope,
    scopeRef: content.scope_ref,
    guards: content.kind === 'lesson' ? guardsOf(content) : [],
  };

  let ran = 0;
  for (const testCase of [own, ...cases]) {
    const ctx = {
      productId: testCase.scope === 'product' ? testCase.scopeRef : null,
      category: testCase.scope === 'category' ? testCase.scopeRef : null,
    };
    const prompt = composePrompt(base, layer, ctx, readFile);
    ran += 1;
    if (testCase === own && prompt.skipped.some((s) => s.revisionId === candidate.id)) {
      return {
        ok: false,
        ran,
        failed: own,
        detail: 'a revisão não se aplica mais ao texto de hoje',
        own: true,
      };
    }
    const verdict = await judge.judge(prompt, testCase);
    if (!verdict.passed) {
      return { ok: false, ran, failed: testCase, detail: verdict.detail, own: testCase === own };
    }
  }
  return { ok: true, ran };
}
