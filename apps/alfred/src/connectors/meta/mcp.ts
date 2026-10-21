/**
 * O cliente MCP da Meta (Streamable HTTP, JSON-RPC 2.0), com o ÚNICO caminho de rede do conector. O token viaja num cabeçalho, então o
 * destino não pode ser "qualquer lugar": só a origem configurada, só `POST` no caminho do servidor, sem redirecionamento (o `fetch`
 * repetiria o cabeçalho para o novo destino) e com prazo em toda chamada. Chama ferramentas POR NOME; nenhum modelo escolhe ferramenta.
 *
 * Aceita resposta `application/json` e `text/event-stream` (o servidor real pode usar qualquer das duas); em ambos pega a mensagem cujo
 * `id` é o do pedido. Tudo o que vem da plataforma é dado não confiável (INV-004): o conteúdo nunca entra em mensagem de erro.
 */
import { MetaError, reasonForStatus } from './errors';
import { META_MCP_CLIENT, META_MCP_PATH, META_MCP_PROTOCOL_VERSION } from './version';
import type { ListedTool } from './tools';

export interface FetchInit {
  method?: string;
  headers?: Record<string, string>;
  body?: string;
  signal?: AbortSignal;
  redirect?: 'error' | 'follow' | 'manual';
}
export type FetchApi = (url: string, init?: FetchInit) => Promise<Response>;

export interface McpClientOptions {
  /** A origem do servidor (`https://mcp.facebook.com`) ou, no falso de rede, `http://fake-meta:4050`. */
  baseUrl: string;
  /** Contém segredo: nunca registrar. */
  token: string;
  timeoutMs?: number;
  fetch?: FetchApi;
}

export interface ToolResult {
  /** O objeto que a ferramenta devolveu (`structuredContent`, ou o JSON do primeiro bloco de texto). */
  data: unknown;
}

const DEFAULT_TIMEOUT_MS = 20_000;

export class McpClient {
  readonly #origin: string;
  readonly #token: string;
  readonly #timeoutMs: number;
  readonly #fetch: FetchApi;
  #nextId = 1;
  #session: string | null = null;
  #initialized = false;

  constructor(options: McpClientOptions) {
    this.#origin = new URL(options.baseUrl).origin;
    this.#token = options.token;
    this.#timeoutMs = options.timeoutMs ?? DEFAULT_TIMEOUT_MS;
    this.#fetch = options.fetch ?? ((url, init) => fetch(url, init));
  }

  async listTools(signal?: AbortSignal): Promise<ListedTool[]> {
    await this.#ensureInitialized(signal);
    const result = await this.#rpc('tools/list', {}, signal);
    const tools = (result as { tools?: unknown } | null)?.tools;
    if (!Array.isArray(tools))
      throw new MetaError('bad_response', 'a lista de ferramentas foge do contrato');
    return tools.flatMap((tool): ListedTool[] => {
      if (typeof tool !== 'object' || tool === null) return [];
      const item = tool as { name?: unknown; inputSchema?: unknown };
      return typeof item.name === 'string'
        ? [{ name: item.name, inputSchema: item.inputSchema }]
        : [];
    });
  }

  async callTool(
    name: string,
    args: Record<string, unknown>,
    signal?: AbortSignal,
  ): Promise<ToolResult> {
    await this.#ensureInitialized(signal);
    const result = (await this.#rpc('tools/call', { name, arguments: args }, signal)) as {
      isError?: unknown;
      structuredContent?: unknown;
      content?: unknown;
    } | null;
    if (result === null || typeof result !== 'object') {
      throw new MetaError('bad_response', 'a resposta da ferramenta foge do contrato');
    }
    if (result.isError === true) {
      // O texto do erro vem da plataforma (INV-004): vira só o motivo, nunca a frase.
      throw new MetaError('rejected', `a Meta recusou a ferramenta ${name}`);
    }
    if (result.structuredContent !== undefined) return { data: result.structuredContent };
    const first = Array.isArray(result.content)
      ? (result.content[0] as { text?: unknown } | undefined)
      : undefined;
    if (typeof first?.text !== 'string') {
      throw new MetaError('bad_response', 'a resposta da ferramenta não traz conteúdo');
    }
    try {
      return { data: JSON.parse(first.text) as unknown };
    } catch {
      throw new MetaError('bad_response', 'a resposta da ferramenta não é JSON');
    }
  }

  async #ensureInitialized(signal?: AbortSignal): Promise<void> {
    if (this.#initialized) return;
    const init = (await this.#rpc(
      'initialize',
      { protocolVersion: META_MCP_PROTOCOL_VERSION, capabilities: {}, clientInfo: META_MCP_CLIENT },
      signal,
    )) as { protocolVersion?: unknown } | null;
    if (init?.protocolVersion !== META_MCP_PROTOCOL_VERSION) {
      throw new MetaError('bad_response', 'o servidor não fala a versão do protocolo fixada');
    }
    this.#initialized = true;
    await this.#post({ jsonrpc: '2.0', method: 'notifications/initialized' }, signal, false);
  }

  async #rpc(method: string, params: unknown, signal?: AbortSignal): Promise<unknown> {
    const id = this.#nextId++;
    const response = await this.#post({ jsonrpc: '2.0', id, method, params }, signal, true);
    const message = await readMessage(response, id);
    if (message.error !== undefined) {
      throw new MetaError('rejected', `a Meta recusou ${method}`);
    }
    return message.result;
  }

  async #post(
    body: unknown,
    signal: AbortSignal | undefined,
    expectBody: boolean,
  ): Promise<Response> {
    const url = `${this.#origin}${META_MCP_PATH}`;
    const timeout = AbortSignal.timeout(this.#timeoutMs);
    const headers: Record<string, string> = {
      'content-type': 'application/json',
      accept: 'application/json, text/event-stream',
      authorization: `Bearer ${this.#token}`,
      'mcp-protocol-version': META_MCP_PROTOCOL_VERSION,
    };
    if (this.#session !== null) headers['mcp-session-id'] = this.#session;
    let response: Response;
    try {
      response = await this.#fetch(url, {
        method: 'POST',
        headers,
        body: JSON.stringify(body),
        redirect: 'error',
        signal: signal === undefined ? timeout : AbortSignal.any([signal, timeout]),
      });
    } catch (error) {
      if (error instanceof MetaError) throw error;
      const name = error instanceof Error ? error.name : '';
      if (name === 'TimeoutError' || name === 'AbortError') {
        throw new MetaError('timeout', 'a Meta não respondeu no prazo', {
          retryable: true,
          cause: error,
        });
      }
      throw new MetaError('network', 'não foi possível falar com a Meta', {
        retryable: true,
        cause: error,
      });
    }
    if (response.status < 200 || response.status >= 300) {
      const reason = reasonForStatus(response.status);
      throw new MetaError(
        reason,
        reason === 'unauthorized'
          ? 'a Meta recusou o token'
          : reason === 'rate_limited'
            ? 'a Meta limitou as chamadas'
            : reason === 'unavailable'
              ? 'a Meta está indisponível agora'
              : 'a Meta recusou o pedido',
        {
          status: response.status,
          retryable: reason === 'unavailable' || reason === 'rate_limited',
        },
      );
    }
    const session = response.headers.get('mcp-session-id');
    if (session !== null && session !== '') this.#session = session;
    if (!expectBody) await response.body?.cancel();
    return response;
  }
}

interface RpcMessage {
  id?: unknown;
  result?: unknown;
  error?: unknown;
}

async function readMessage(response: Response, id: number): Promise<RpcMessage> {
  const type = response.headers.get('content-type') ?? '';
  let text: string;
  try {
    text = await response.text();
  } catch (error) {
    throw new MetaError('network', 'a resposta da Meta foi cortada', {
      retryable: true,
      cause: error,
    });
  }
  const candidates: unknown[] = [];
  try {
    if (type.includes('text/event-stream')) {
      for (const line of text.split('\n')) {
        if (line.startsWith('data:')) candidates.push(JSON.parse(line.slice(5).trim()));
      }
    } else {
      candidates.push(JSON.parse(text));
    }
  } catch {
    throw new MetaError('bad_response', 'a Meta respondeu algo que não é JSON');
  }
  const match = candidates
    .flatMap((c) => (Array.isArray(c) ? c : [c]))
    .find(
      (c): c is RpcMessage => typeof c === 'object' && c !== null && (c as RpcMessage).id === id,
    );
  if (match === undefined)
    throw new MetaError('bad_response', 'a Meta não respondeu a este pedido');
  return match;
}
