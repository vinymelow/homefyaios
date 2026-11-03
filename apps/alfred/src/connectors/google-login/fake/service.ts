/**
 * O serviço `fake-google` (M13; ADR-056; mesmo desenho do `fake-meta`, ADR-037): o Google FALSO atrás de HTTP, para o `alfred-api` (que troca o código
 * e busca as chaves) e o navegador do teste (que é redirecionado ao `/authorize`) verem o MESMO provedor. As rotas `/__fake/*` são o painel de
 * controle do teste. Só existe em desenvolvimento e teste (INV-013): nunca roda com `CONNECTORS_MODE=real`, não está em `compose.prod.yml` e o
 * `/__fake/*` só atende a rede interna.
 *
 *  - `POST /__fake/identity`  `{ email, emailVerified? }` ou `{ email: null }` (o "usuário" nega): quem entra na próxima vez
 *  - `POST /__fake/tamper`    estraga o que o provedor devolve (`FakeGoogleTamper`)
 *  - `POST /__fake/app`       (re)cadastra o "app do Google Cloud": `{ redirectUris, browserOrigin? }` (o cliente e a chave de teste não mudam)
 *  - `POST /__fake/reset`     volta ao estado de fábrica
 *  - `GET  /__fake/state`     as chamadas que chegaram (sem segredo nem código)
 *  - `GET  /healthz`          o Compose confere se subiu
 */
import { createServer, type IncomingMessage, type Server, type ServerResponse } from 'node:http';
import type { AddressInfo } from 'node:net';
import { z } from 'zod';
import { noopLogger, type Logger } from '../../../lib/logger';
import { isInternalAddress } from '../../shopify/fake/service';
import type { FakeGoogle } from './server';

const Identity = z.strictObject({
  email: z.string().min(3).max(254).nullable(),
  emailVerified: z.union([z.boolean(), z.literal('true'), z.literal('false')]).optional(),
});
const Tamper = z.strictObject({
  wrongIssuer: z.boolean().optional(),
  wrongAudience: z.boolean().optional(),
  expired: z.boolean().optional(),
  wrongNonce: z.boolean().optional(),
  unknownKey: z.boolean().optional(),
  algNone: z.boolean().optional(),
  omitEmail: z.boolean().optional(),
  tokenStatus: z.number().int().min(400).max(599).optional(),
  authorizeStatus: z.number().int().min(400).max(599).optional(),
});

const App = z.strictObject({
  redirectUris: z.array(z.url()).max(10),
  browserOrigin: z.url().optional(),
});

export interface FakeGoogleServiceOptions {
  server: FakeGoogle;
  host?: string;
  /** `0` escolhe uma porta livre (os testes). */
  port?: number;
  logger?: Logger;
}

export interface FakeGoogleService {
  url: string;
  server: FakeGoogle;
  close(): Promise<void>;
}

function readBody(request: IncomingMessage): Promise<string> {
  return new Promise((resolve, reject) => {
    const chunks: Buffer[] = [];
    request.on('data', (chunk: Buffer) => chunks.push(chunk));
    request.on('end', () => resolve(Buffer.concat(chunks).toString('utf8')));
    request.on('error', reject);
  });
}

function send(response: ServerResponse, status: number, body: unknown): void {
  response.writeHead(status, { 'content-type': 'application/json' });
  response.end(JSON.stringify(body));
}

export async function startFakeGoogleService(
  options: FakeGoogleServiceOptions,
): Promise<FakeGoogleService> {
  const log = options.logger ?? noopLogger;
  const server = options.server;

  const http: Server = createServer((request, response) => {
    void handle(request, response).catch((error: unknown) => {
      log.error({ erro: (error as Error).message }, 'falha no Google falso');
      if (!response.headersSent) send(response, 500, { error: 'erro interno do Google falso' });
      else response.end();
    });
  });

  async function control<T>(
    request: IncomingMessage,
    response: ServerResponse,
    schema: z.ZodType<T>,
    apply: (value: T) => void,
  ): Promise<void> {
    const text = await readBody(request);
    const parsed = schema.safeParse(text.trim() === '' ? {} : JSON.parse(text));
    if (!parsed.success)
      return send(response, 422, { errors: parsed.error.issues.map((i) => i.message) });
    apply(parsed.data);
    return send(response, 200, { ok: true });
  }

  async function handle(request: IncomingMessage, response: ServerResponse): Promise<void> {
    const url = new URL(request.url ?? '/', 'http://fake-google.internal');
    const method = request.method ?? 'GET';
    if (method === 'GET' && url.pathname === '/healthz')
      return send(response, 200, { status: 'ok' });
    if (url.pathname.startsWith('/__fake/')) {
      // O painel de controle é só da rede interna (o navegador do teste usa só o /authorize).
      if (!isInternalAddress(request.socket.remoteAddress)) {
        return send(response, 403, { error: 'o Google falso só atende a rede interna' });
      }
      if (method === 'GET' && url.pathname === '/__fake/state')
        return send(response, 200, server.state());
      if (method === 'POST' && url.pathname === '/__fake/reset') {
        server.reset();
        return send(response, 200, { ok: true });
      }
      if (method === 'POST' && url.pathname === '/__fake/identity') {
        return control(request, response, Identity, (v) =>
          server.signInAs(
            v.email === null
              ? null
              : {
                  email: v.email,
                  ...(v.emailVerified === undefined ? {} : { emailVerified: v.emailVerified }),
                },
          ),
        );
      }
      if (method === 'POST' && url.pathname === '/__fake/app') {
        return control(request, response, App, (v) => {
          server.app = { ...server.app, redirectUris: v.redirectUris };
          if (v.browserOrigin !== undefined) server.browserOrigin = new URL(v.browserOrigin).origin;
        });
      }
      if (method === 'POST' && url.pathname === '/__fake/tamper') {
        return control(request, response, Tamper, (v) => {
          server.tamper = v;
        });
      }
      return send(response, 404, { error: 'não existe' });
    }
    return server.handle(request, response);
  }

  await new Promise<void>((resolve, reject) => {
    http.once('error', reject);
    http.listen(options.port ?? 0, options.host ?? '127.0.0.1', () => resolve());
  });
  const address = http.address() as AddressInfo;
  const host =
    address.address === '::' || address.address === '0.0.0.0' ? '127.0.0.1' : address.address;
  return {
    url: `http://${host}:${address.port}`,
    server,
    close: () =>
      new Promise<void>((resolve) => {
        http.closeAllConnections();
        http.close(() => resolve());
      }),
  };
}
