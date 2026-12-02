/**
 * `SdkAgentRunner`: a tarefa roda como UMA chamada isolada de `query()` do Claude Agent SDK (IMPLEMENTATION.md §8.1, ADR-034).
 *
 * O que isola o agente (cada item tem teste em `runner.sdk.test.ts` e `agents-env.test.ts`):
 *  - `env` é o ambiente INTEIRO do subprocesso do SDK (ele substitui, não mescla): só `PATH`, `HOME` e `ANTHROPIC_API_KEY`.
 *    Nenhuma credencial de escrita existe aqui (INV-001), e a chave da Anthropic é a única que o agente enxerga;
 *  - `tools` lista só as ferramentas nativas liberadas ao agente (normalmente nenhuma: sem arquivo, sem terminal);
 *  - `settingSources: []` e `strictMcpConfig`: nenhum settings, CLAUDE.md, skill, hook nem servidor MCP do disco (a skill e o
 *    conhecimento entram no prompt, montados por `prompts.ts`);
 *  - `permissionMode: 'dontAsk'` e `permissionPrompts: 'none'`: o que não foi pré-aprovado é negado, sem perguntar a ninguém;
 *  - o hook `PreToolUse` registra cada chamada e NEGA qualquer ferramenta fora da lista do agente, mesmo por nome parecido;
 *  - `persistSession: false`: o que importa fica em `agent_tasks`; transcrição do modelo não é guardada.
 * O SDK inicia um subprocesso e traz arquivos próprios, então NÃO é empacotado: é carregado dinamicamente e só existe na
 * imagem do `alfred-agents` (ADR-034). Nos testes, uma função `query` falsa imita o fluxo de mensagens.
 */
import type { z } from 'zod';
import { noopLogger, type Logger } from '../lib/logger';
import {
  EMPTY_USAGE,
  isToolContent,
  type AgentRunSpec,
  type AgentRunner,
  type AgentTool,
  type RunOutcome,
  type Usage,
} from './runner';

/** O nome do servidor MCP em processo; o SDK prefixa cada ferramenta com `mcp__alfred__`. */
export const MCP_SERVER_NAME = 'alfred';
export const MCP_PREFIX = `mcp__${MCP_SERVER_NAME}__`;
/** O que uma única resposta de ferramenta pode devolver ao modelo: o excesso é cortado (e avisado). */
export const MAX_TOOL_OUTPUT_CHARS = 60_000;

type ToolBlock = { type: 'text'; text: string } | { type: 'image'; data: string; mimeType: string };

interface CallToolResult {
  content: ToolBlock[];
  isError?: boolean;
}

/** A parte do Claude Agent SDK que usamos. O módulo real (`@anthropic-ai/claude-agent-sdk`) tem este formato. */
export interface SdkModule {
  query(params: {
    prompt: string;
    options: SdkOptions;
  }): AsyncIterable<SdkMessage> & { close?: () => void };
  createSdkMcpServer(options: { name: string; tools: unknown[] }): unknown;
  tool(
    name: string,
    description: string,
    shape: z.ZodRawShape,
    handler: (args: Record<string, unknown>) => Promise<CallToolResult>,
  ): unknown;
}

export interface SdkMessage {
  type: string;
  subtype?: string;
  [key: string]: unknown;
}

export interface SdkHookInput {
  hook_event_name: string;
  tool_name?: string;
  tool_input?: unknown;
}

/** As opções que passamos ao `query()` (nomes conferidos contra os tipos do SDK 0.3). */
export interface SdkOptions {
  systemPrompt: string;
  model: string;
  tools: string[];
  mcpServers: Record<string, unknown>;
  strictMcpConfig: true;
  allowedTools: string[];
  permissionMode: 'dontAsk';
  permissionPrompts: 'none';
  settingSources: never[];
  persistSession: false;
  maxTurns: number;
  maxBudgetUsd: number;
  outputFormat: { type: 'json_schema'; schema: Record<string, unknown> };
  env: Record<string, string>;
  hooks: {
    PreToolUse: {
      hooks: ((input: SdkHookInput) => Promise<Record<string, unknown>>)[];
    }[];
  };
  abortController: AbortController;
}

export interface ToolCallRecord {
  tool: string;
  allowed: boolean;
}

export interface SdkAgentRunnerOptions {
  sdk: SdkModule;
  /** A chave da Anthropic: a ÚNICA credencial que o subprocesso do agente recebe. */
  apiKey: string;
  /** O PATH do subprocesso. */
  path?: string;
  /** O HOME do subprocesso: um diretório descartável, nunca o do usuário. */
  home?: string;
  logger?: Logger;
  /** Chamado a cada ferramenta que o modelo tenta usar (a auditoria da tarefa). */
  onToolCall?: (call: ToolCallRecord) => void;
}

/** O módulo real do SDK. Vem em `node_modules` da imagem do Alfred (G-200); o build da imagem falha se ele não carregar. */
export async function loadSdk(): Promise<SdkModule> {
  const specifier = '@anthropic-ai/claude-agent-sdk';
  try {
    return (await import(/* @vite-ignore */ specifier)) as SdkModule;
  } catch (error) {
    throw new Error(
      `o Claude Agent SDK não está instalado neste processo (${specifier}); reconstrua a imagem do Alfred`,
      { cause: error },
    );
  }
}

const sumOf = (
  usage:
    | Record<
        string,
        {
          inputTokens?: number;
          outputTokens?: number;
          cacheReadInputTokens?: number;
          cacheCreationInputTokens?: number;
        }
      >
    | undefined,
): { input: number; output: number } => {
  let input = 0;
  let output = 0;
  for (const model of Object.values(usage ?? {})) {
    input +=
      (model.inputTokens ?? 0) +
      (model.cacheReadInputTokens ?? 0) +
      (model.cacheCreationInputTokens ?? 0);
    output += model.outputTokens ?? 0;
  }
  return { input, output };
};

/** Dólares (float do SDK) → micro-dólares inteiros: a única conversão do float, na fronteira (INV-010). */
const toMicros = (usd: unknown): number =>
  typeof usd === 'number' && Number.isFinite(usd) && usd > 0 ? Math.round(usd * 1_000_000) : 0;

function usageOf(result: SdkMessage | undefined, startedAt: number): Usage {
  if (!result) return { ...EMPTY_USAGE, durationMs: Date.now() - startedAt };
  const tokens = sumOf(result.modelUsage as Parameters<typeof sumOf>[0]);
  return {
    costUsdMicros: toMicros(result.total_cost_usd),
    numTurns: typeof result.num_turns === 'number' ? result.num_turns : 0,
    inputTokens: tokens.input,
    outputTokens: tokens.output,
    durationMs:
      typeof result.duration_ms === 'number' ? result.duration_ms : Date.now() - startedAt,
    sdkSessionId: typeof result.session_id === 'string' ? result.session_id : null,
  };
}

/**
 * Traduz a mensagem final do SDK (§8.1): `success` com saída estruturada vira sucesso; os subtipos de erro viram
 * `invalid_output`, `budget_exceeded` ou `error`. O runtime ainda valida a saída com zod: o SDK não é a última palavra.
 */
export function mapResult(result: SdkMessage | undefined, startedAt: number): RunOutcome {
  const usage = usageOf(result, startedAt);
  if (!result)
    return { status: 'error', message: 'o SDK terminou sem mensagem de resultado', usage };
  const detail = Array.isArray(result.errors)
    ? result.errors.filter((e) => typeof e === 'string').join('; ')
    : '';
  switch (result.subtype) {
    case 'success':
      if (result.is_error === true) {
        return {
          status: 'error',
          message: typeof result.result === 'string' ? result.result : 'erro da API',
          usage,
        };
      }
      if (result.structured_output === undefined || result.structured_output === null) {
        return {
          status: 'invalid_output',
          message: 'o agente terminou sem a saída estruturada',
          usage,
        };
      }
      return { status: 'success', output: result.structured_output, usage };
    case 'error_max_structured_output_retries':
      return {
        status: 'invalid_output',
        message: detail || 'o agente não conseguiu devolver JSON que bata com o esquema',
        usage,
      };
    case 'error_max_budget_usd':
      return {
        status: 'budget_exceeded',
        message: detail || 'o teto de custo da tarefa foi atingido',
        usage,
      };
    case 'error_max_turns':
      return { status: 'error', message: detail || 'o agente passou do limite de turnos', usage };
    default:
      return {
        status: 'error',
        message: detail || `o SDK terminou com ${String(result.subtype)}`,
        usage,
      };
  }
}

/** Embrulha a ferramenta para o SDK: JSON como texto, corte do excesso, erro vira resposta de erro (nunca derruba a tarefa). */
export function wrapTool(
  tool: AgentTool,
  log: Logger,
): (args: Record<string, unknown>) => Promise<CallToolResult> {
  return async (args) => {
    try {
      const result = await tool.run(args);
      // A resposta com imagem (ADR-068): o texto vai primeiro, depois cada imagem como bloco do MCP.
      const body = isToolContent(result) ? result.text : result;
      let text = JSON.stringify(body) ?? 'null';
      if (text.length > MAX_TOOL_OUTPUT_CHARS) {
        text = `${text.slice(0, MAX_TOOL_OUTPUT_CHARS)}…[cortado: a resposta passou de ${MAX_TOOL_OUTPUT_CHARS} caracteres]`;
      }
      const content: ToolBlock[] = [{ type: 'text', text }];
      if (isToolContent(result)) {
        for (const image of result.images) {
          content.push({ type: 'image', data: image.base64, mimeType: image.mimeType });
        }
      }
      return { content };
    } catch (error) {
      log.warn({ err: error, tool: tool.name }, 'ferramenta do agente falhou');
      const message = error instanceof Error ? error.message : 'erro desconhecido';
      return {
        content: [{ type: 'text', text: JSON.stringify({ error: message }) }],
        isError: true,
      };
    }
  };
}

export class SdkAgentRunner implements AgentRunner {
  readonly mode = 'sdk' as const;
  readonly #sdk: SdkModule;
  readonly #apiKey: string;
  readonly #path: string;
  readonly #home: string;
  readonly #log: Logger;
  readonly #onToolCall: (call: ToolCallRecord) => void;

  constructor(options: SdkAgentRunnerOptions) {
    this.#sdk = options.sdk;
    this.#apiKey = options.apiKey;
    this.#path = options.path ?? process.env.PATH ?? '/usr/local/bin:/usr/bin:/bin';
    this.#home = options.home ?? '/tmp/agent';
    this.#log = options.logger ?? noopLogger;
    this.#onToolCall = options.onToolCall ?? (() => undefined);
  }

  /** As opções do `query()` para esta tarefa. Exposto para os testes provarem o isolamento. */
  buildOptions(spec: AgentRunSpec, abortController: AbortController): SdkOptions {
    const sdk = this.#sdk;
    const server = sdk.createSdkMcpServer({
      name: MCP_SERVER_NAME,
      tools: spec.toolbox.tools.map((t) =>
        sdk.tool(t.name, t.description, t.shape, wrapTool(t, this.#log)),
      ),
    });
    const mcpTools = spec.toolbox.tools.map((t) => `${MCP_PREFIX}${t.name}`);
    const allowed = new Set<string>([...mcpTools, ...spec.builtinTools]);
    return {
      systemPrompt: spec.systemPrompt,
      model: spec.model,
      tools: [...spec.builtinTools],
      mcpServers: { [MCP_SERVER_NAME]: server },
      strictMcpConfig: true,
      allowedTools: [...allowed],
      permissionMode: 'dontAsk',
      permissionPrompts: 'none',
      settingSources: [],
      persistSession: false,
      maxTurns: spec.maxTurns,
      maxBudgetUsd: spec.maxBudgetMicros / 1_000_000,
      outputFormat: { type: 'json_schema', schema: spec.outputSchema },
      // O `env` SUBSTITUI o ambiente do subprocesso: nada além disto chega ao agente (INV-001, INV-008).
      env: { PATH: this.#path, HOME: this.#home, ANTHROPIC_API_KEY: this.#apiKey },
      hooks: {
        PreToolUse: [
          {
            hooks: [
              async (input) => {
                const name = input.tool_name ?? '';
                const ok = allowed.has(name);
                this.#onToolCall({ tool: name, allowed: ok });
                if (ok) return {};
                return {
                  hookSpecificOutput: {
                    hookEventName: 'PreToolUse',
                    permissionDecision: 'deny',
                    permissionDecisionReason: `a ferramenta ${name} não está na lista deste agente`,
                  },
                };
              },
            ],
          },
        ],
      },
      abortController,
    };
  }

  async run(spec: AgentRunSpec): Promise<RunOutcome> {
    const startedAt = Date.now();
    const controller = new AbortController();
    const onAbort = (): void => controller.abort();
    spec.signal.addEventListener('abort', onAbort, { once: true });
    if (spec.signal.aborted) controller.abort();
    let timedOut = false;
    const timer = setTimeout(() => {
      timedOut = true;
      controller.abort();
    }, spec.timeoutMs);

    let result: SdkMessage | undefined;
    let stream: ReturnType<SdkModule['query']> | undefined;
    try {
      stream = this.#sdk.query({
        prompt: spec.taskPrompt,
        options: this.buildOptions(spec, controller),
      });
      for await (const message of stream) {
        if (message.type === 'result') result = message;
      }
      return mapResult(result, startedAt);
    } catch (error) {
      const message = timedOut
        ? `tempo esgotado (${Math.round(spec.timeoutMs / 1000)} s)`
        : controller.signal.aborted
          ? 'tarefa cancelada'
          : error instanceof Error
            ? error.message
            : 'erro desconhecido do SDK';
      // O resultado parcial, se veio, ainda diz quanto a tarefa gastou até cair.
      return { status: 'error', message, usage: usageOf(result, startedAt) };
    } finally {
      clearTimeout(timer);
      spec.signal.removeEventListener('abort', onAbort);
      stream?.close?.();
    }
  }
}
