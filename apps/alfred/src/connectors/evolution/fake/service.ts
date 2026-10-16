/**
 * O serviço `fake-evolution` (ADR-039 ponto 10; mesmo desenho do `fake-shopify`, ADR-037): a Evolution FALSA atrás de HTTP, para
 * que os processos da pilha (o `alfred-executor` que envia, o "celular do dono" que responde, o teste que confere) vejam a MESMA
 * conversa, como veriam a de verdade.
 *
 * Só existe em desenvolvimento e teste (INV-013): nunca roda com `CONNECTORS_MODE=real`, não está em `compose.prod.yml`, e só
 * atende conexões da rede interna. Rotas:
 *  - `POST /message/sendText/<instância>`, `GET /instance/connectionState/<instância>`, `POST /webhook/set/<instância>` e
 *    `GET /webhook/find/<instância>`: o mesmo protocolo da Evolution (chave no cabeçalho `apikey`);
 *  - `POST /__fake/phone`      o celular do dono manda uma mensagem (entregue ao webhook do Alfred, com o segredo);
 *  - `GET  /__fake/sent`       tudo o que o Alfred enviou (id, número, texto), do mais antigo ao mais novo;
 *  - `GET  /__fake/deliveries` as entregas do celular ao webhook e o que o Alfred respondeu;
 *  - `POST /__fake/faults`     a(s) próxima(s) tentativa(s) de envio falha(m) (`http`, `network` ou `bad_body`);
 *  - `POST /__fake/connection` o estado da conexão (`open`, `connecting`, `close`);
 *  - `POST /__fake/reset`      limpa o que foi enviado e as faltas;
 *  - `GET  /healthz`           o Compose confere se subiu.
 */
import { createServer, type IncomingMessage, type Server, type ServerResponse } from 'node:http';
import type { AddressInfo } from 'node:net';
import { z } from 'zod';
import { noopLogger, type Logger } from '../../../lib/logger';
import { isInternalAddress } from '../../shopify/fake/service';
import { EVOLUTION_SECRET_HEADER } from '../webhook';
import { FakeEvolutionServer, type FakeWebhook } from './server';

const MAX_BODY_BYTES = 256 * 1024;

const PhoneBody = z.strictObject({
  text: z.string().max(10_000).optional(),
  quotedId: z.string().min(1).max(100).optional(),
  ageSeconds: z
    .number()
    .int()
    .min(0)
    .max(86_400 * 7)
    .optional(),
  forwarded: z.boolean().optional(),
  group: z.boolean().optional(),
  fromMe: z.boolean().optional(),
  from: z
    .string()
    .regex(/^\d{8,15}$/)
    .optional(),
  kind: z.enum(['text', 'audio']).optional(),
  lid: z.boolean().optional(),
  id: z.string().min(1).max(100).optional(),
});

const FaultBody = z.strictObject({
  kind: z.enum(['http', 'network', 'bad_body']),
  status: z.number().int().min(400).max(599).optional(),
  times: z.number().int().min(1).max(50).default(1),
});

export interface FakeWebhookTarget {
  /** O endereço base do webhook do `alfred-api` (`http://alfred-api:3001/webhooks/evolution`); a Evolution acrescenta `/messages-upsert`. */
  url: string;
  /** O segredo que a Evolution devolve no cabeçalho `X-Evolution-Secret` (o `EVOLUTION_WEBHOOK_SECRET` do `alfred-api`). */
  secret: string;
}

export interface FakeEvolutionServiceOptions {
  server?: FakeEvolutionServer;
  host?: string;
  /** `0` escolhe uma porta livre (os testes). */
  port?: number;
  /** Já registra o webhook, como se o dono tivesse rodado o registro. Sem isto, o celular não entrega nada. */
  webhook?: FakeWebhookTarget;
  logger?: Logger;
}

export interface FakeEvolutionService {
  /** `http://host:porta` onde a Evolution atende. */
  url: string;
  server: FakeEvolutionServer;
  idle(): Promise<void>;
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

export async function startFakeEvolutionService(
  options: FakeEvolutionServiceOptions = {},
): Promise<FakeEvolutionService> {
  const log = options.logger ?? noopLogger;
  const server = options.server ?? new FakeEvolutionServer();
  if (options.webhook) {
    const hook: FakeWebhook = {
      enabled: true,
      url: options.webhook.url,
      headers: { [EVOLUTION_SECRET_HEADER]: options.webhook.secret },
      byEvents: true,
      events: ['MESSAGES_UPSERT'],
    };
    server.webhook = hook;
  }

  const http: Server = createServer((request, response) => {
    void handle(request, response).catch((error: unknown) => {
      log.error({ erro: (error as Error).message }, 'falha na Evolution falsa');
      if (!response.headersSent) send(response, 500, { error: 'erro interno da Evolution falsa' });
      else response.end();
    });
  });

  async function handle(request: IncomingMessage, response: ServerResponse): Promise<void> {
    if (!isInternalAddress(request.socket.remoteAddress)) {
      send(response, 403, { error: 'a Evolution falsa só atende a rede interna' });
      return;
    }
    const url = new URL(request.url ?? '/', 'http://fake-evolution.internal');
    const method = request.method ?? 'GET';

    if (method === 'GET' && url.pathname === '/healthz') {
      send(response, 200, { status: 'ok' });
      return;
    }

    if (/^\/(?:message|instance|webhook)\//.test(url.pathname)) {
      const body = method === 'POST' ? await readBody(request) : undefined;
      const headers: Record<string, string> = {};
      for (const [name, value] of Object.entries(request.headers)) {
        if (typeof value === 'string') headers[name] = value;
      }
      let answer: Response;
      try {
        answer = await server.fetch(`http://fake-evolution.internal${url.pathname}`, {
          method,
          headers,
          ...(body === undefined ? {} : { body }),
        });
      } catch {
        // Falta de rede injetada: o serviço derruba a conexão, como uma Evolution que caiu no meio do envio.
        request.socket.destroy();
        return;
      }
      response.writeHead(answer.status, {
        'content-type': answer.headers.get('content-type') ?? 'application/json',
      });
      response.end(await answer.text());
      return;
    }

    if (method === 'POST' && url.pathname === '/__fake/phone') {
      const parsed = PhoneBody.safeParse(JSON.parse((await readBody(request)) || '{}'));
      if (!parsed.success) {
        send(response, 422, { errors: parsed.error.issues.map((i) => i.message) });
        return;
      }
      send(response, 200, await server.phoneSends(parsed.data));
      return;
    }
    if (method === 'GET' && url.pathname === '/__fake/sent') {
      send(response, 200, server.sent);
      return;
    }
    if (method === 'GET' && url.pathname === '/__fake/deliveries') {
      send(response, 200, server.deliveries);
      return;
    }
    if (method === 'GET' && url.pathname === '/__fake/requests') {
      send(response, 200, server.requests);
      return;
    }
    if (method === 'POST' && url.pathname === '/__fake/faults') {
      const parsed = FaultBody.safeParse(JSON.parse((await readBody(request)) || '{}'));
      if (!parsed.success) {
        send(response, 422, { errors: parsed.error.issues.map((i) => i.message) });
        return;
      }
      const { kind, status, times } = parsed.data;
      server.fault(kind === 'http' ? { kind, status: status ?? 500 } : { kind }, times);
      send(response, 200, { queued: times });
      return;
    }
    if (method === 'POST' && url.pathname === '/__fake/connection') {
      const parsed = z
        .strictObject({ state: z.enum(['open', 'connecting', 'close']) })
        .safeParse(JSON.parse((await readBody(request)) || '{}'));
      if (!parsed.success) {
        send(response, 422, { errors: parsed.error.issues.map((i) => i.message) });
        return;
      }
      server.connection = parsed.data.state;
      send(response, 200, { state: server.connection });
      return;
    }
    if (method === 'POST' && url.pathname === '/__fake/reset') {
      const keep = server.webhook;
      server.reset();
      server.webhook = keep; // o registro do webhook é da montagem da pilha, não de um teste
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
    idle: () => server.idle(),
    close() {
      return new Promise<void>((resolve, reject) => {
        http.close((error) => (error ? reject(error) : resolve()));
        http.closeAllConnections();
      });
    },
  };
}
