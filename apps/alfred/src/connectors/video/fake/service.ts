/**
 * O serviço `fake-video` (M5; ADR-041, ponto 11; mesmo desenho do `fake-shopify`, do `fake-evolution` e do `fake-ultravox`, ADR-037): o
 * provedor de vídeo FALSO atrás de HTTP, para que os processos da pilha (o `alfred-executor` que envia e consulta, o teste que confere o
 * que foi cobrado) vejam o MESMO provedor, como veriam o de verdade.
 *
 * Só existe em desenvolvimento e teste (INV-013): nunca roda com `CONNECTORS_MODE=real`, não está em `compose.prod.yml`, só atende
 * conexões da rede interna e só confere chaves constantes e claramente falsas (`keys.ts`). Rotas:
 *  - Kling   `POST /v1/videos/{text2video,image2video}`, `GET /v1/videos/{text2video,image2video}/:id`, `GET /files/:id.mp4`;
 *  - Veo     `POST /v1beta/models/:modelo:predictLongRunning`, `GET /v1beta/models/:modelo/operations/:id`, `GET /v1beta/files/:id:download`;
 *  - `GET  /__fake/jobs`      os jobs aceitos (estado, defeito, segundos, o pedido), do mais antigo ao mais novo;
 *  - `GET  /__fake/requests`  o que o provedor recebeu (método, caminho, se a credencial conferiu, o corpo; nunca a credencial);
 *  - `GET  /__fake/counts`    o que seria COBRADO: jobs e segundos aceitos (inclusive o de resposta perdida), por protocolo;
 *  - `GET/POST /__fake/config`  lê / muda o comportamento (consultas até pronto, defeitos, respostas perdidas, falhas programadas);
 *  - `POST /__fake/reset`     esquece tudo e volta ao padrão;
 *  - `GET  /healthz`          o Compose confere se subiu.
 */
import { createServer, type IncomingMessage, type Server, type ServerResponse } from 'node:http';
import type { AddressInfo } from 'node:net';
import { noopLogger, type Logger } from '../../../lib/logger';
import { isInternalAddress } from '../../shopify/fake/service';
import { FakeVideoServer, FakeVideoSettingsPatch } from './server';
import { handleKling } from './wire-kling';
import { handleVeo } from './wire-veo';
import type { WireRequest, WireResponse } from './wire';

const MAX_BODY_BYTES = 256 * 1024;
const HOST_HEADER = /^[a-z0-9]([a-z0-9.-]*[a-z0-9])?(?::\d{1,5})?$/i;

export interface FakeVideoServiceOptions {
  server?: FakeVideoServer;
  host?: string;
  /** `0` escolhe uma porta livre (os testes). */
  port?: number;
  /** A origem que os endereços de download usam quando o cliente não manda `Host` (`http://fake-video:4040`). */
  publicUrl?: string;
  logger?: Logger;
}

export interface FakeVideoService {
  /** `http://host:porta` onde o provedor falso atende. */
  url: string;
  server: FakeVideoServer;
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

function sendJson(response: ServerResponse, status: number, body: unknown): void {
  response.writeHead(status, { 'content-type': 'application/json', 'cache-control': 'no-store' });
  response.end(JSON.stringify(body));
}

const sleep = (ms: number): Promise<void> => new Promise((resolve) => setTimeout(resolve, ms));

export async function startFakeVideoService(
  options: FakeVideoServiceOptions = {},
): Promise<FakeVideoService> {
  const log = options.logger ?? noopLogger;
  const fake = options.server ?? new FakeVideoServer();
  let fallbackOrigin = options.publicUrl === undefined ? null : new URL(options.publicUrl).origin;

  const http: Server = createServer((request, response) => {
    void handle(request, response).catch((error: unknown) => {
      log.error({ erro: (error as Error).message }, 'falha no provedor de vídeo falso');
      if (!response.headersSent)
        sendJson(response, 500, { error: 'erro interno do provedor de vídeo falso' });
      else response.end();
    });
  });

  function originOf(request: IncomingMessage): string {
    const host = request.headers.host;
    if (host !== undefined && HOST_HEADER.test(host)) return `http://${host}`;
    return fallbackOrigin ?? 'http://127.0.0.1';
  }

  function jobsView(): unknown[] {
    return fake.jobs().map((job) => ({
      id: job.id,
      fileId: job.fileId,
      protocol: job.protocol,
      kind: job.kind,
      clientRef: job.clientRef,
      seconds: job.seconds,
      aspect: job.aspect,
      defect: job.defect,
      polls: job.polls,
      state: fake.stateOf(job),
      prompt: job.prompt,
      negativePrompt: job.negativePrompt,
      images: job.images,
      createdAt: new Date(job.createdAtMs).toISOString(),
    }));
  }

  /** Rotas de controle e de saúde. `true`: o pedido era uma delas e já foi respondido. */
  async function control(
    request: IncomingMessage,
    response: ServerResponse,
    method: string,
    path: string,
  ): Promise<boolean> {
    const reply = (status: number, body: unknown): true => {
      sendJson(response, status, body);
      return true;
    };
    if (method === 'GET') {
      switch (path) {
        case '/healthz':
          return reply(200, { status: 'ok' });
        case '/__fake/jobs':
          return reply(200, jobsView());
        case '/__fake/requests':
          return reply(200, fake.requests());
        case '/__fake/counts':
          return reply(200, fake.counts());
        case '/__fake/config':
          return reply(200, fake.settings);
        default:
          return false;
      }
    }
    if (method === 'POST' && path === '/__fake/config') {
      let body: unknown;
      try {
        const text = await readBody(request);
        body = text.trim() === '' ? {} : JSON.parse(text);
      } catch {
        return reply(400, { error: 'o corpo não é JSON' });
      }
      const parsed = FakeVideoSettingsPatch.safeParse(body);
      if (!parsed.success) {
        return reply(422, {
          errors: parsed.error.issues.map((issue) => `${issue.path.join('.')}: ${issue.message}`),
        });
      }
      return reply(200, fake.configure(parsed.data));
    }
    if (method === 'POST' && path === '/__fake/reset') {
      fake.reset();
      return reply(200, { ok: true });
    }
    return false;
  }

  async function handle(request: IncomingMessage, response: ServerResponse): Promise<void> {
    if (!isInternalAddress(request.socket.remoteAddress)) {
      sendJson(response, 403, { error: 'o provedor de vídeo falso só atende a rede interna' });
      return;
    }
    const url = new URL(request.url ?? '/', 'http://fake-video.internal');
    const method = request.method ?? 'GET';
    if (await control(request, response, method, url.pathname)) return;

    let body: unknown;
    let bodyIsJson = false;
    if (method === 'POST') {
      const text = await readBody(request);
      if (text.trim() !== '') {
        try {
          body = JSON.parse(text);
          bodyIsJson = true;
        } catch {
          /* corpo que não é JSON: o protocolo responde o erro dele */
        }
      }
    }
    const headers: Record<string, string | undefined> = {};
    for (const [name, value] of Object.entries(request.headers)) {
      headers[name] = Array.isArray(value) ? value.join(', ') : value;
    }
    const wire: WireRequest = {
      method,
      path: url.pathname,
      query: url.searchParams,
      headers,
      body,
      bodyIsJson,
      origin: originOf(request),
    };

    const delay = fake.settings.delayMs;
    if (delay > 0) await sleep(delay);

    const outcome = handleKling(fake, wire) ?? handleVeo(fake, wire);
    if (!outcome) {
      sendJson(response, 404, { error: 'Not Found' });
      return;
    }
    const answer: WireResponse = outcome.response;
    const status = answer.kind === 'drop' ? 0 : answer.kind === 'redirect' ? 302 : answer.status;
    fake.record({
      protocol: outcome.protocol,
      method,
      path: url.pathname,
      authorized: outcome.authorized,
      status,
      ...(outcome.logBody && bodyIsJson ? { body } : {}),
    });

    switch (answer.kind) {
      case 'json':
        sendJson(response, answer.status, answer.body);
        return;
      case 'file':
        response.writeHead(answer.status, {
          'content-type': answer.contentType,
          'content-length': String(answer.bytes.byteLength),
          'cache-control': 'no-store',
        });
        response.end(Buffer.from(answer.bytes));
        return;
      case 'redirect':
        response.writeHead(302, { location: answer.location });
        response.end();
        return;
      case 'drop':
        // O pedido foi aceito (e cobrado), mas a resposta se perde: o serviço derruba a conexão, como um provedor que caiu no meio.
        request.socket.destroy();
        return;
    }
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
  fallbackOrigin ??= `http://${host}:${address.port}`;

  return {
    url: `http://${host}:${address.port}`,
    server: fake,
    close() {
      return new Promise<void>((resolve, reject) => {
        http.close((error) => (error ? reject(error) : resolve()));
        http.closeAllConnections();
      });
    },
  };
}
