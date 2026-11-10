/**
 * O `AgentRunner` do modo falso (ADR-034, INV-013): faz o papel do Claude com roteiros determinísticos (`fake/a1.ts` a `a6.ts`).
 * É o padrão do desenvolvimento, dos testes e do e2e: sem chave, sem chamada, sem custo. Os roteiros chamam as MESMAS
 * ferramentas de leitura do agente de verdade e escrevem a saída do mesmo contrato; validação, gravação, custo e eventos são do
 * runtime e valem igual nos dois modos.
 *
 * O custo e os turnos são simulados (taxas por modelo e contagem de chamadas), só para o livro de custos e os tetos terem o
 * que contar; `sdkSessionId` fica nulo, o que marca a tarefa como simulada.
 *
 * Diretivas (`fake:<ação>[:A#]`) nas anotações do envio dirigem o roteiro e injetam falhas, para o e2e provar cada caminho da
 * máquina de estados sem tocar no código: `rework`, `block`, `thin` (o A3; `rework:A6` e `block:A6` fazem o mesmo no roteiro de
 * vídeo); `invalid-once`, `invalid-always`, `error-once`, `budget`, `expensive` (qualquer agente; o A1 se não disser qual). Só
 * este runner as lê, e ele nunca é montado em modo real.
 */
import type { OutputAgentId } from '@homefy/contracts/agents';
import { a1 } from './fake/a1';
import { a2 } from './fake/a2';
import { a3 } from './fake/a3';
import { a4 } from './fake/a4';
import { a5 } from './fake/a5';
import { a6 } from './fake/a6';
import { a7 } from './fake/a7';
import { a8 } from './fake/a8';
import { a9 } from './fake/a9';
import { a10 } from './fake/a10';
import { a11 } from './fake/a11';
import { custom } from './fake/custom';
import { slug, type FakeScript } from './fake/common';
import type { AgentRunner, AgentRunSpec, RunOutcome, Usage } from './runner';
import { FIXTURE_COMPETITORS } from './web/fixtures';
import { notesOf, type TaskInput } from './task-input';

export const FAKE_SCRIPTS: Readonly<Record<OutputAgentId, FakeScript>> = {
  A1: a1,
  A2: a2,
  A3: a3,
  A4: a4,
  A5: a5,
  A6: a6,
  A7: a7,
  A8: a8,
  A9: a9,
  A10: a10,
  A11: a11,
};

/** Preço simulado por token, em micro-dólares: entrada e saída (haiku, sonnet e opus). */
const RATES = {
  haiku: { input: 1, output: 5 },
  sonnet: { input: 3, output: 15 },
  opus: { input: 15, output: 75 },
} as const;

/** A que agente cada ação se aplica quando o dono não diz (`fake:invalid-once` = A1). */
const DEFAULT_AGENT: Readonly<Record<string, OutputAgentId>> = {
  rework: 'A3',
  block: 'A3',
  thin: 'A3',
  'invalid-once': 'A1',
  'invalid-always': 'A1',
  'error-once': 'A1',
  budget: 'A1',
  expensive: 'A1',
};

export interface FakeDirective {
  action: string;
  agent: OutputAgentId;
}

export function parseDirectives(text: string): FakeDirective[] {
  const found: FakeDirective[] = [];
  for (const m of text.matchAll(/\bfake:([a-z]+(?:-[a-z]+)*)(?::(A\d))?\b/g)) {
    const action = m[1] as string;
    if (!(action in DEFAULT_AGENT)) continue;
    // Um agente que não existe neste marco invalida a diretiva inteira (nada de cair no agente padrão por engano).
    if (m[2] !== undefined && !/^A[1-6]$/.test(m[2])) continue;
    found.push({
      action,
      agent: (m[2] as OutputAgentId | undefined) ?? (DEFAULT_AGENT[action] as OutputAgentId),
    });
  }
  return found;
}

export interface FakeRunnerOptions {
  /** Troca o roteiro de um agente (os testes de runtime usam). */
  scripts?: Partial<Record<OutputAgentId, FakeScript>>;
  /** Diretivas acrescentadas às das anotações do envio (`rework`, `invalid-once:A2`...). */
  directives?: readonly string[];
  /** O "WebSearch" falso: os concorrentes de uma categoria. Padrão: o índice de `web/fixtures.ts`. */
  competitors?: (category: string) => readonly string[];
  clock?: () => Date;
}

const usageOf = (
  spec: AgentRunSpec,
  calls: number,
  output: unknown,
  startedAt: number,
  extraMicros = 0,
): Usage => {
  const rate = RATES[spec.model];
  const inputTokens = 1_500 + 400 * calls + Math.ceil(spec.taskPrompt.length / 4);
  const outputTokens = Math.ceil((JSON.stringify(output ?? '').length || 40) / 4);
  return {
    costUsdMicros: inputTokens * rate.input + outputTokens * rate.output + extraMicros,
    numTurns: calls + 1,
    inputTokens,
    outputTokens,
    durationMs: Math.max(1, Date.now() - startedAt),
    sdkSessionId: null,
  };
};

export class FakeAgentRunner implements AgentRunner {
  readonly mode = 'fake' as const;
  readonly #scripts: Readonly<Record<OutputAgentId, FakeScript>>;
  readonly #extra: readonly FakeDirective[];
  readonly #clock: () => Date;
  readonly #competitors: (category: string) => readonly string[];

  constructor(options: FakeRunnerOptions = {}) {
    this.#scripts = { ...FAKE_SCRIPTS, ...options.scripts };
    this.#extra = parseDirectives((options.directives ?? []).map((d) => `fake:${d}`).join(' '));
    this.#clock = options.clock ?? (() => new Date());
    this.#competitors =
      options.competitors ?? ((category) => FIXTURE_COMPETITORS[slug(category)] ?? []);
  }

  async run(spec: AgentRunSpec): Promise<RunOutcome> {
    const startedAt = Date.now();
    const agent = spec.agent as OutputAgentId;
    const input = spec.input as TaskInput;
    const applicable = [...this.#extra, ...parseDirectives(notesOf(input))]
      .filter((d) => d.agent === agent)
      .map((d) => d.action);
    const has = (action: string): boolean => applicable.includes(action);
    const fail = (
      status: 'invalid_output' | 'budget_exceeded' | 'error',
      message: string,
    ): RunOutcome => ({
      status,
      message,
      usage: usageOf(spec, 0, null, startedAt),
    });

    if (spec.signal.aborted) return fail('error', 'tarefa cancelada antes de começar');
    if (has('budget'))
      return fail('budget_exceeded', 'estouro de orçamento simulado (fake:budget)');
    if (has('invalid-always') || (has('invalid-once') && input.attempt === 1)) {
      return fail('invalid_output', 'saída simulada fora do contrato (fake:invalid)');
    }
    if (has('error-once') && input.attempt === 1) {
      return fail('error', 'falha transitória simulada: 529 overloaded (fake:error-once)');
    }

    let calls = 0;
    const counted = {
      tools: spec.toolbox.tools,
      call: async (name: string, args?: Record<string, unknown>) => {
        calls += 1;
        return spec.toolbox.call(name, args);
      },
    };
    try {
      // Um agente criado pela tela (`U01`…, T-1109) tem um roteiro só: o do contrato genérico dele.
      const script = /^U\d{2}$/.test(spec.agent) ? custom : this.#scripts[agent];
      const output = await script({
        agent,
        input,
        toolbox: counted,
        now: this.#clock(),
        directives: new Set(applicable),
        competitorsFor: this.#competitors,
      });
      const usage = usageOf(
        spec,
        calls,
        output,
        startedAt,
        has('expensive') ? spec.maxBudgetMicros : 0,
      );
      return { status: 'success', output, usage };
    } catch (error) {
      return {
        status: 'error',
        message: `o roteiro do ${agent} falhou: ${error instanceof Error ? error.message : 'erro desconhecido'}`,
        usage: usageOf(spec, calls, null, startedAt),
      };
    }
  }
}
