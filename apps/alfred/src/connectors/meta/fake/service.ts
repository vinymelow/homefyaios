/**
 * O serviço `fake-meta` (ADR-047 ponto 3; mesmo desenho do `fake-shopify`/`fake-winninghunter`, ADR-037): a Meta FALSA atrás de HTTP, para
 * que os processos da pilha (o scheduler que ingere, o executor que cria rascunhos) e o teste que confere o que aconteceu vejam a MESMA
 * plataforma. O protocolo é o MCP de verdade (`POST /ads`); as rotas `/__fake/*` são o painel de controle do teste.
 *
 * Só existe em desenvolvimento e teste (INV-013): nunca roda com `CONNECTORS_MODE=real`, não está em `compose.prod.yml`, só atende a rede
 * interna e só confere tokens constantes e claramente falsos.
 *  - `POST /ads`               o protocolo MCP;
 *  - `POST /__fake/faults`     a(s) próxima(s) chamada(s) falha(m);
 *  - `POST /__fake/accounts`   acrescenta uma conta (para testar moeda e fuso);
 *  - `POST /__fake/entities`   cria uma entidade como se o dono a tivesse criado à mão;
 *  - `POST /__fake/metrics`    grava as métricas de um dia de uma entidade;
 *  - `POST /__fake/drift`      muda o esquema de uma ferramenta (ou a remove);
 *  - `POST /__fake/create-active`  a plataforma passa a devolver o recém-criado como ATIVO;
 *  - `POST /__fake/reset`      volta ao estado de fábrica;
 *  - `GET  /__fake/state`      contas, entidades e chamadas que chegaram (a verdade independente do Alfred);
 *  - `GET  /healthz`           o Compose confere se subiu.
 */
import { createServer, type IncomingMessage, type Server, type ServerResponse } from 'node:http';
import type { AddressInfo } from 'node:net';
import { z } from 'zod';
import { noopLogger, type Logger } from '../../../lib/logger';
import { isInternalAddress } from '../../shopify/fake/service';
import { FakeMeta } from './server';

const MAX_BODY_BYTES = 256 * 1024;

const Account = z.strictObject({
  id: z.string().min(1),
  name: z.string().min(1),
  currency: z.string().regex(/^[A-Z]{3}$/),
  timezone: z.string().min(1),
  status: z.enum(['ACTIVE', 'DISABLED']),
  spend_cap: z.string().nullable(),
});
const Entity = z.strictObject({
  id: z.string().min(1),
  accountId: z.string().min(1),
  level: z.enum(['campaign', 'adset', 'ad']),
  parentId: z.string().nullable(),
  name: z.string().min(1),
  status: z.enum(['ACTIVE', 'PAUSED', 'ARCHIVED']),
  dailyBudget: z.string().nullable(),
});
const Metric = z.strictObject({
  entityId: z.string().min(1),
  date: z.string().regex(/^\d{4}-\d{2}-\d{2}$/),
  spend: z.string(),
  impressions: z.number().int().min(0),
  clicks: z.number().int().min(0),
  addToCart: z.number().int().min(0),
  checkout: z.number().int().min(0),
  purchases: z.number().int().min(0),
  purchaseValue: z.string(),
  frequency: z.string(),
});
const Fault = z.discriminatedUnion('kind', [
  z.strictObject({
    kind: z.literal('http'),
    status: z.number().int().min(400).max(599),
    times: z.number().int().min(1).max(50).default(1),
    tool: z.string().optional(),
  }),
  z.strictObject({
    kind: z.literal('network'),
    times: z.number().int().min(1).max(50).default(1),
    tool: z.string().optional(),
  }),
  z.strictObject({
    kind: z.literal('bad_body'),
    times: z.number().int().min(1).max(50).default(1),
    tool: z.string().optional(),
  }),
  z.strictObject({
    kind: z.literal('tool_error'),
    times: z.number().int().min(1).max(50).default(1),
    tool: z.string().optional(),
  }),
]);
const Drift = z.strictObject({
  tool: z.string().min(1),
  schema: z.record(z.string(), z.unknown()).nullable(),
});

export interface FakeMetaServiceOptions {
  server?: FakeMeta;
  host?: string;
  /** `0` escolhe uma porta livre (os testes). */
  port?: number;
  logger?: Logger;
}

export interface FakeMetaService {
  /** `http://host:porta` onde a Meta falsa atende. */
  url: string;
  server: FakeMeta;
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

export async function startFakeMetaService(
  options: FakeMetaServiceOptions = {},
): Promise<FakeMetaService> {
  const log = options.logger ?? noopLogger;
  const server = options.server ?? new FakeMeta();

  const http: Server = createServer((request, response) => {
    void handle(request, response).catch((error: unknown) => {
      log.error({ erro: (error as Error).message }, 'falha na Meta falsa');
      if (!response.headersSent) send(response, 500, { error: 'erro interno da Meta falsa' });
      else response.end();
    });
  });

  async function control<T>(
    request: IncomingMessage,
    response: ServerResponse,
    schema: z.ZodType<T>,
    apply: (value: T) => unknown,
  ): Promise<void> {
    const parsed = schema.safeParse(parseJson(await readBody(request)));
    if (!parsed.success) {
      send(response, 422, { errors: parsed.error.issues.map((i) => i.message) });
      return;
    }
    send(response, 200, apply(parsed.data) ?? { ok: true });
  }

  async function handle(request: IncomingMessage, response: ServerResponse): Promise<void> {
    if (!isInternalAddress(request.socket.remoteAddress)) {
      send(response, 403, { error: 'a Meta falsa só atende a rede interna' });
      return;
    }
    const url = new URL(request.url ?? '/', 'http://fake-meta.internal');
    const method = request.method ?? 'GET';

    if (method === 'GET' && url.pathname === '/healthz')
      return send(response, 200, { status: 'ok' });
    if (method === 'GET' && url.pathname === '/__fake/state')
      return send(response, 200, server.state());
    if (method === 'POST' && url.pathname === '/__fake/reset') {
      server.reset();
      return send(response, 200, { ok: true });
    }
    if (method === 'POST' && url.pathname === '/__fake/faults')
      return control(request, response, Fault, (f) => (server.injectFault(f), { queued: f.times }));
    if (method === 'POST' && url.pathname === '/__fake/accounts')
      return control(request, response, Account, (a) => server.addAccount(a));
    if (method === 'POST' && url.pathname === '/__fake/entities')
      return control(request, response, Entity, (e) => server.seedEntity(e));
    if (method === 'POST' && url.pathname === '/__fake/metrics') {
      return control(request, response, Metric, ({ entityId, date, ...metric }) =>
        server.setMetric(entityId, date, metric),
      );
    }
    if (method === 'POST' && url.pathname === '/__fake/drift') {
      return control(request, response, Drift, (d) => server.driftTool(d.tool, d.schema as never));
    }
    if (method === 'POST' && url.pathname === '/__fake/create-active')
      return control(request, response, z.strictObject({ on: z.boolean().default(true) }), (b) =>
        server.createActive(b.on),
      );

    const body = method === 'POST' ? await readBody(request) : '';
    const headers = Object.fromEntries(
      Object.entries(request.headers).map(([k, v]) => [k, Array.isArray(v) ? v.join(',') : v]),
    );
    const reply = server.handleHttp({ method, path: url.pathname, headers, body });
    if (reply.drop) {
      request.socket.destroy();
      return;
    }
    response.writeHead(reply.status, reply.headers);
    response.end(reply.body);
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
    close() {
      return new Promise<void>((resolve, reject) => {
        http.close((error) => (error ? reject(error) : resolve()));
        http.closeAllConnections();
      });
    },
  };
}
