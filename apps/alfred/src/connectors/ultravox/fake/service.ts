/**
 * O serviço `fake-ultravox` (ADR-040 ponto 8; mesmo desenho do `fake-evolution` e do `fake-shopify`, ADR-037): a Ultravox FALSA atrás
 * de HTTP, para que os processos da pilha (o `alfred-api` que cria a chamada, o teste que faz o papel do MODELO) vejam as MESMAS
 * chamadas, como veriam as da Ultravox de verdade.
 *
 * Só existe em desenvolvimento e teste (INV-013): nunca roda com `CONNECTORS_MODE=real`, não está em `compose.prod.yml`, só atende
 * conexões da rede interna e só confere uma chave constante e claramente falsa. Rotas:
 *  - `POST /api/calls`                  o mesmo protocolo da Ultravox (chave em `X-API-Key`); devolve `callId` e `joinUrl` (`fake:…`);
 *  - `GET  /api/accounts/me`            o "testar conexão" do cofre (M11, T-1116): aceita qualquer chave de 8+ caracteres que não comece
 *                                       com `invalid` (a chave guardada no cofre é de teste) e devolve uma conta de mentira;
 *  - `GET  /__fake/calls`               as chamadas criadas, sem os tokens (id, duração, ferramentas), da mais antiga à mais nova;
 *  - `POST /__fake/calls/:id/invoke`    faz o papel do MODELO: chama a ferramenta pelo endereço, pelo método e com o cabeçalho que a
 *                                       DEFINIÇÃO manda, com o token que a chamada entregou. `omitAuth` tira o cabeçalho; `token`
 *                                       põe outro valor (a chamada de outra conversa). Responde o que o Alfred respondeu;
 *  - `POST /__fake/faults`              a(s) próxima(s) criação(ões) de chamada falha(m) (`http`, `network` ou `bad_body`);
 *  - `POST /__fake/reset`               esquece as chamadas e as faltas;
 *  - `GET  /healthz`                    o Compose confere se subiu.
 */
import { createServer, type IncomingMessage, type Server, type ServerResponse } from 'node:http';
import type { AddressInfo } from 'node:net';
import { z } from 'zod';
import { noopLogger, type Logger } from '../../../lib/logger';
import { isInternalAddress } from '../../shopify/fake/service';
import { UltravoxError } from '../errors';
import type { FetchApi } from '../transport';
import { ULTRAVOX_ACCOUNT_PATH } from '../account';
import { ULTRAVOX_CALLS_PATH, FAKE_ULTRAVOX_API_KEY } from '../version';
import { FakeUltravox } from './server';

const MAX_BODY_BYTES = 256 * 1024;

const InvokeBody = z.strictObject({
  tool: z.string().min(1).max(100),
  args: z.unknown().optional(),
  omitAuth: z.boolean().optional(),
  token: z.string().min(1).max(200).optional(),
});

const FaultBody = z.strictObject({
  kind: z.enum(['http', 'network', 'bad_body']),
  status: z.number().int().min(400).max(599).optional(),
  times: z.number().int().min(1).max(50).default(1),
});

export interface FakeUltravoxServiceOptions {
  server?: FakeUltravox;
  host?: string;
  /** `0` escolhe uma porta livre (os testes). */
  port?: number;
  /**
   * A origem do `alfred-api` na rede interna (`http://alfred-api:3001`). As definições das ferramentas apontam para o endereço
   * PÚBLICO (`ALFRED_PUBLIC_URL`), que numa pilha local não é alcançável de dentro do Compose; ao invocar uma ferramenta a Ultravox
   * falsa troca só a origem por esta, e mantém o caminho, o método e o cabeçalho que a definição manda.
   */
  toolsOrigin?: string;
  /** O `fetch` que chama as ferramentas (os testes trocam). */
  fetch?: FetchApi;
  logger?: Logger;
}

export interface FakeUltravoxService {
  /** `http://host:porta` onde a Ultravox atende. */
  url: string;
  server: FakeUltravox;
  /** Muda a origem onde as ferramentas são chamadas (o teste só sabe a porta do `alfred-api` depois de subi-lo). `null`: a das definições. */
  setToolsOrigin(origin: string | null): void;
  close(): Promise<void>;
}

function readBody(request: IncomingMessage): Promise<string> {
  return new Promise((resolve, reject) => {
    const chunks: Buffer[] = [];
    let size = 0;
    request.on('data', (chunk: Buffer) => {
      size += chunk.length;
      if (size > MAX_BODY_BYTES) {
        reject(new Error('corpo grande demais'));
        request.destroy();
        return;
      }
      chunks.push(chunk);
    });
    request.on('end', () => resolve(Buffer.concat(chunks).toString('utf8')));
    request.on('error', reject);
  });
}

function send(response: ServerResponse, status: number, body: unknown): void {
  response.writeHead(status, { 'content-type': 'application/json' });
  response.end(typeof body === 'string' ? body : JSON.stringify(body));
}

const parseJson = (text: string): unknown => (text.trim() === '' ? {} : JSON.parse(text));

export async function startFakeUltravoxService(
  options: FakeUltravoxServiceOptions = {},
): Promise<FakeUltravoxService> {
  const log = options.logger ?? noopLogger;
  const server = options.server ?? new FakeUltravox();
  let toolsOrigin: string | null =
    options.toolsOrigin === undefined ? null : new URL(options.toolsOrigin).origin;
  const baseFetch: FetchApi = options.fetch ?? ((url, init) => fetch(url, init));
  // Só a origem muda: o caminho, o método e o cabeçalho continuam os da definição.
  const toolFetch: FetchApi = (url, init) => {
    if (toolsOrigin === null) return baseFetch(url, init);
    const target = new URL(url);
    return baseFetch(`${toolsOrigin}${target.pathname}${target.search}`, init);
  };

  const http: Server = createServer((request, response) => {
    void handle(request, response).catch((error: unknown) => {
      log.error({ erro: (error as Error).message }, 'falha na Ultravox falsa');
      if (!response.headersSent) send(response, 500, { error: 'erro interno da Ultravox falsa' });
      else response.end();
    });
  });

  async function handle(request: IncomingMessage, response: ServerResponse): Promise<void> {
    if (!isInternalAddress(request.socket.remoteAddress)) {
      send(response, 403, { error: 'a Ultravox falsa só atende a rede interna' });
      return;
    }
    const url = new URL(request.url ?? '/', 'http://fake-ultravox.internal');
    const method = request.method ?? 'GET';

    if (method === 'GET' && url.pathname === '/healthz') {
      send(response, 200, { status: 'ok' });
      return;
    }

    if (method === 'GET' && url.pathname === ULTRAVOX_ACCOUNT_PATH) {
      const key = request.headers['x-api-key'];
      if (typeof key !== 'string' || key.length < 8 || key.startsWith('invalid')) {
        send(response, 401, { detail: 'chave de API inválida' });
        return;
      }
      send(response, 200, { accountId: 'fake-account-0001', name: 'Conta falsa' });
      return;
    }

    if (method === 'POST' && url.pathname === ULTRAVOX_CALLS_PATH) {
      const key = request.headers['x-api-key'];
      if (key !== FAKE_ULTRAVOX_API_KEY) {
        send(response, 401, { detail: 'chave de API inválida' });
        return;
      }
      let body: unknown;
      try {
        body = parseJson(await readBody(request));
      } catch {
        send(response, 400, { detail: 'o corpo não é JSON' });
        return;
      }
      try {
        const created = await server.createCall(body as never);
        const call = server.calls.get(created.callId);
        send(response, 201, {
          callId: created.callId,
          joinUrl: created.joinUrl,
          created: call?.createdAt.toISOString() ?? new Date().toISOString(),
          maxDuration: call?.request.maxDuration ?? null,
          languageHint: call?.request.languageHint ?? null,
        });
      } catch (error) {
        if (error instanceof UltravoxError && error.reason === 'network') {
          // Falta de rede injetada: o serviço derruba a conexão, como uma Ultravox que caiu no meio da criação.
          request.socket.destroy();
          return;
        }
        if (error instanceof UltravoxError && error.reason === 'bad_response') {
          // Falta de corpo injetada: 2xx com um corpo que foge do contrato.
          send(response, 200, '"isto não é o que a Ultravox devolve"');
          return;
        }
        const status = error instanceof UltravoxError && error.status !== null ? error.status : 400;
        send(response, status, { detail: 'pedido de chamada recusado' });
      }
      return;
    }

    if (method === 'GET' && url.pathname === '/__fake/calls') {
      send(
        response,
        200,
        [...server.calls.values()].map((call) => ({
          callId: call.callId,
          joinUrl: call.joinUrl,
          createdAt: call.createdAt.toISOString(),
          maxDuration: call.request.maxDuration,
          tools: call.request.selectedTools.map((tool) => ({
            name: tool.temporaryTool.modelToolName,
            kind: 'http' in tool.temporaryTool ? 'servidor' : 'cliente',
          })),
        })),
      );
      return;
    }

    const invoke = /^\/__fake\/calls\/([^/]+)\/invoke$/.exec(url.pathname);
    if (method === 'POST' && invoke) {
      const parsed = InvokeBody.safeParse(parseJson(await readBody(request)));
      if (!parsed.success) {
        send(response, 422, { errors: parsed.error.issues.map((i) => i.message) });
        return;
      }
      const { tool, args, omitAuth, token } = parsed.data;
      try {
        const out = await server.invokeTool(
          decodeURIComponent(invoke[1] as string),
          tool,
          args ?? {},
          {
            fetch: toolFetch,
            ...(omitAuth === undefined ? {} : { omitAuth }),
            ...(token === undefined ? {} : { token }),
          },
        );
        send(response, 200, out);
      } catch (error) {
        if (error instanceof UltravoxError) {
          send(response, error.status ?? 400, { detail: error.message });
          return;
        }
        throw error;
      }
      return;
    }

    if (method === 'POST' && url.pathname === '/__fake/faults') {
      const parsed = FaultBody.safeParse(parseJson(await readBody(request)));
      if (!parsed.success) {
        send(response, 422, { errors: parsed.error.issues.map((i) => i.message) });
        return;
      }
      const { kind, status, times } = parsed.data;
      server.injectFault({ kind, times, ...(status === undefined ? {} : { status }) });
      send(response, 200, { queued: times });
      return;
    }
    if (method === 'POST' && url.pathname === '/__fake/reset') {
      server.reset();
      send(response, 200, { ok: true });
      return;
    }
    send(response, 404, { error: 'Not Found' });
  }

  await new Promise<void>((resolve, reject) => {
    http.once('error', reject);
    http.listen(options.port ?? 0, options.host ?? '127.0.0.1', () => {
      http.off('error', reject);
      resolve();
    });
  });
  const address = http.address() as AddressInfo;
  const host = options.host && options.host !== '0.0.0.0' ? options.host : '127.0.0.1';

  return {
    url: `http://${host}:${address.port}`,
    server,
    setToolsOrigin(origin) {
      toolsOrigin = origin === null ? null : new URL(origin).origin;
    },
    close() {
      return new Promise<void>((resolve, reject) => {
        http.close((error) => (error ? reject(error) : resolve()));
        http.closeAllConnections();
      });
    },
  };
}
