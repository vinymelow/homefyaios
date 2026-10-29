/**
 * O comando `alfred eval <agente>` (M11; ADR-049 §5; ROADMAP T-1107): roda os casos de regressão do agente com o prompt de HOJE (a base + as
 * revisões aplicadas) e o modelo de verdade. É a avaliação que o caminho de aplicação não faz (lá o juiz é o estático, sem modelo e sem custo):
 * o dono, ou o agente de código antes de levar uma lição para os arquivos do repositório, roda à mão. Nunca na CI nem nos testes (INV-013): os
 * testes trocam o runner por um roteiro.
 */
import { EvalAnswer } from '@homefy/contracts/agents';
import type { Queryable } from '@homefy/db';
import { z } from 'zod';
import type { AgentId } from '../agents/definitions';
import { composePrompt, readAppliedRevisions, type ComposedPrompt } from '../agents/overlay';
import type { AssembledPrompt } from '../agents/prompts';
import type { AgentRunner } from '../agents/runner';
import type { AgentSettings } from '../agents/settings';
import { makeToolbox } from '../agents/tools/base';
import { activeEvalCases, type CaseJudge, type CaseVerdict, type EvalCase } from './evaluator';

const EVAL_TASK =
  'Regression check. Answer the case in input.case as you would in a real task (short, no tools), then say honestly whether your answer does what input.must_not forbids. Return the EvalAnswer JSON.';

const { $schema: _ignored, ...EVAL_SCHEMA } = z.toJSONSchema(EvalAnswer) as Record<string, unknown>;

/** O juiz com o modelo de verdade: o agente responde ao caso com o prompt montado, e a própria resposta diz se viola o `must_not`. */
export class ModelCaseJudge implements CaseJudge {
  readonly mode = 'model' as const;
  readonly #runner: AgentRunner;
  readonly #settings: AgentSettings;

  constructor(runner: AgentRunner, settings: AgentSettings) {
    this.#runner = runner;
    this.#settings = settings;
  }

  async judge(prompt: ComposedPrompt, testCase: EvalCase): Promise<CaseVerdict> {
    const input = { case: testCase.input, must_not: testCase.mustNot, expected: testCase.expected };
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), this.#settings.timeoutMs);
    try {
      const outcome = await this.#runner.run({
        agent: testCase.agent as AgentId,
        model: this.#settings.model,
        systemPrompt: prompt.text,
        promptVersion: prompt.hash,
        taskPrompt: JSON.stringify({ task: EVAL_TASK, input }),
        input,
        outputSchema: EVAL_SCHEMA,
        maxTurns: 2,
        maxBudgetMicros: this.#settings.maxBudgetMicros,
        timeoutMs: this.#settings.timeoutMs,
        builtinTools: [],
        toolbox: makeToolbox([]),
        signal: controller.signal,
      });
      if (outcome.status !== 'success') {
        return { passed: false, detail: `o modelo não respondeu (${outcome.status})` };
      }
      const answer = EvalAnswer.safeParse(outcome.output);
      if (!answer.success) return { passed: false, detail: 'a resposta não bate com o contrato' };
      return answer.data.violates_must_not
        ? { passed: false, detail: answer.data.why }
        : { passed: true, detail: 'ok' };
    } finally {
      clearTimeout(timer);
    }
  }
}

export interface EvalReport {
  agent: string;
  promptVersion: string;
  results: { caseId: string; input: string; passed: boolean; detail: string }[];
}

/** Roda os casos ativos do agente com a camada aplicada de hoje (no contexto de cada lição: o produto, a categoria). */
export async function runAgentEval(
  db: Queryable,
  base: AssembledPrompt,
  judge: CaseJudge,
  readFile: (path: string) => string | null,
): Promise<EvalReport> {
  const applied = await readAppliedRevisions(db, base.agent);
  const cases = await activeEvalCases(db, base.agent, null);
  const results: EvalReport['results'] = [];
  let version = base.hash;
  for (const testCase of cases) {
    const prompt = composePrompt(
      base,
      applied,
      {
        productId: testCase.scope === 'product' ? testCase.scopeRef : null,
        category: testCase.scope === 'category' ? testCase.scopeRef : null,
      },
      readFile,
    );
    version = prompt.hash;
    const verdict = await judge.judge(prompt, testCase);
    results.push({ caseId: testCase.id, input: testCase.input, ...verdict });
  }
  return { agent: base.agent, promptVersion: version, results };
}
