/**
 * A porta do runtime de agentes (ADR-034). O runtime (`runtime.ts`) não sabe se fala com o Claude de verdade ou com um roteiro:
 * entrega um `AgentRunSpec` (prompt, esquema de saída, ferramentas de leitura, tetos) e recebe um `RunOutcome`. Há duas
 * implementações: `SdkAgentRunner` (o `query()` do Claude Agent SDK, só com `CONNECTORS_MODE=real` e a chave da Anthropic) e
 * `FakeAgentRunner` (determinístico, o padrão: INV-013). Validação com zod, gravação do artefato, custo e eventos são do
 * runtime e valem igual nas duas.
 */
import type { z } from 'zod';
import type { AgentId } from './definitions';

/**
 * O que uma ferramenta devolve quando a resposta leva uma IMAGEM (ADR-068): o texto (JSON, com o aviso de conteúdo de fora) e a imagem. O
 * `SdkAgentRunner` a entrega ao modelo como um bloco de imagem do MCP; o `FakeAgentRunner` e os testes a leem como está. Toda outra ferramenta
 * continua devolvendo JSON livre.
 */
export interface ToolContent {
  readonly kind: 'tool_content';
  /** O texto que acompanha a imagem (JSON); conteúdo de fora vem embrulhado em `untrusted`. */
  readonly text: unknown;
  readonly images: readonly { readonly mimeType: string; readonly base64: string }[];
}

export const isToolContent = (value: unknown): value is ToolContent =>
  typeof value === 'object' &&
  value !== null &&
  (value as { kind?: unknown }).kind === 'tool_content' &&
  Array.isArray((value as { images?: unknown }).images);

/** Uma ferramenta em processo: só LÊ, e o produto da tarefa vem do contexto dela, nunca do argumento (ADR-034, INV-004). */
export interface AgentTool {
  /** `get_facts`: o nome sem prefixo (o SDK acrescenta `mcp__alfred__`). */
  name: string;
  description: string;
  /** Os argumentos que o modelo pode passar (forma de objeto do zod). Ferramenta sem argumento: `{}`. */
  shape: z.ZodRawShape;
  /** Executa. O que sai vai ao modelo como JSON; conteúdo de fora vem embrulhado em `untrusted`. */
  run(args: Record<string, unknown>): Promise<unknown>;
}

/** As ferramentas de uma tarefa, já presas ao produto dela. */
export interface Toolbox {
  tools: readonly AgentTool[];
  /** Chama pelo nome (o `FakeAgentRunner` usa isto no lugar do modelo). Lança se a ferramenta não for do agente. */
  call(name: string, args?: Record<string, unknown>): Promise<unknown>;
}

export interface AgentRunSpec {
  /** Do pacote (`A1`…) ou criado pela tela (`U01`…, T-1109). */
  agent: AgentId | `U${string}`;
  /** Alias do modelo (`haiku`, `sonnet`, `opus`); o runner traduz. */
  model: 'haiku' | 'sonnet' | 'opus';
  systemPrompt: string;
  /** SHA-256 do prompt montado: o `prompt_version` da tarefa. */
  promptVersion: string;
  /** `JSON.stringify({ task, input })`: a entrada é DADO. */
  taskPrompt: string;
  /** A entrada já decodificada (o roteiro do fake lê dela; o SDK recebe só o texto). */
  input: unknown;
  /** JSON Schema da saída (gerado do mesmo zod que valida depois). */
  outputSchema: Record<string, unknown>;
  maxTurns: number;
  /** Teto em micro-dólares (INV-010). O SDK recebe dólares, só na fronteira. */
  maxBudgetMicros: number;
  timeoutMs: number;
  /** Ferramentas nativas liberadas ao agente; `[]` para quase todos (nada de arquivo nem terminal). */
  builtinTools: readonly string[];
  toolbox: Toolbox;
  /** Cancelada pelo runtime no tempo limite ou no desligamento. */
  signal: AbortSignal;
}

export interface Usage {
  /** Custo estimado, em micro-dólares (INV-010). */
  costUsdMicros: number;
  numTurns: number;
  inputTokens: number;
  outputTokens: number;
  durationMs: number;
  sdkSessionId: string | null;
}

export type RunOutcome =
  | { status: 'success'; output: unknown; usage: Usage }
  /** O modelo não conseguiu devolver JSON que bata com o esquema. */
  | { status: 'invalid_output'; message: string; usage: Usage }
  | { status: 'budget_exceeded'; message: string; usage: Usage }
  /** Rede, limite de taxa, 5xx, tempo esgotado, turnos demais: o orquestrador tenta de novo (§7.4). */
  | { status: 'error'; message: string; usage: Usage };

export interface AgentRunner {
  readonly mode: 'sdk' | 'fake';
  run(spec: AgentRunSpec): Promise<RunOutcome>;
}

export const EMPTY_USAGE: Usage = Object.freeze({
  costUsdMicros: 0,
  numTurns: 0,
  inputTokens: 0,
  outputTokens: 0,
  durationMs: 0,
  sdkSessionId: null,
});
