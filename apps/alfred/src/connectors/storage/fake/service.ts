/**
 * O serviço `fake-r2` (M5; ADR-041, ponto 11; mesmo desenho do `fake-shopify` e do `fake-video`, ADR-037): um armazenamento S3 FALSO atrás
 * de HTTP, para o executor (que escreve com o par de escrita) e a API (que lê com o par de leitura) verem o MESMO bucket, como veriam o
 * R2 de verdade. Só em desenvolvimento e teste (INV-013): nunca roda com `CONNECTORS_MODE=real`, não está em `compose.prod.yml` e só
 * atende a rede interna. Rotas (caminho no estilo path: `/<bucket>/<chave>`; toda chamada de dados exige assinatura SigV4):
 *  - `PUT`  grava (só com a chave de escrita); confere o `sha256` assinado contra o corpo;
 *  - `HEAD` e `GET` leem (as duas chaves); `GET` aceita `Range: bytes=a-b`, `a-` e `-n` e responde 206 com `Content-Range`;
 *  - `DELETE` NÃO existe: 405 (INV-006), e a tentativa fica no registro;
 *  - `GET  /__fake/objects`         o que está guardado (chave, tamanho, tipo, sha256, quem gravou);
 *  - `GET  /__fake/raw?key=`        os bytes de um objeto (para o teste conferir o conteúdo);
 *  - `GET  /__fake/requests`        o que o armazenamento recebeu (método, caminho, chave de acesso, status; nunca o segredo);
 *  - `GET/POST /__fake/config`      falhas de `PUT` programadas, armazenamento que corta o arquivo, espera;
 *  - `POST /__fake/reset`, `GET /healthz`.
 */
import { createHash } from 'node:crypto';
import { createServer, type IncomingMessage, type Server, type ServerResponse } from 'node:http';
import type { AddressInfo } from 'node:net';
import { noopLogger, type Logger } from '../../../lib/logger';
import { isInternalAddress } from '../../shopify/fake/service';
import { FakeR2, FakeR2SettingsPatch } from './server';
import { verifySigV4 } from './sigv4';

const MAX_OBJECT_BYTES = 256 * 1024 * 1024;
const MAX_CONTROL_BODY = 64 * 1024;

export interface FakeR2ServiceOptions {
  /** O bucket que o serviço atende (`R2_BUCKET`). */
  bucket: string;
  server?: FakeR2;
  host?: string;
  /** `0` escolhe uma porta livre (os testes). */
  port?: number;
  logger?: Logger;
}

export interface FakeR2Service {
  /** `http://host:porta` onde o armazenamento atende. */
  url: string;
  server: FakeR2;
  close(): Promise<void>;
}

function readBody(request: IncomingMessage, limit: number): Promise<Buffer> {
  return new Promise((resolve, reject) => {
    const chunks: Buffer[] = [];
    let size = 0;
    request.on('data', (chunk: Buffer) => {
      size += chunk.length;
      if (size > limit) {
        reject(new Error('corpo grande demais'));
        request.destroy();
        return;
      }
      chunks.push(chunk);
    });
    request.on('end', () => resolve(Buffer.concat(chunks)));
    request.on('error', reject);
  });
}

const sendJson = (response: ServerResponse, status: number, body: unknown): void => {
  response.writeHead(status, { 'content-type': 'application/json', 'cache-control': 'no-store' });
  response.end(JSON.stringify(body));
};

/** O erro no formato do S3 (XML). Em `HEAD` não vai corpo. */
function sendError(
  response: ServerResponse,
  method: string,
  status: number,
  code: string,
  message: string,
): void {
  const body = `<?xml version="1.0" encoding="UTF-8"?><Error><Code>${code}</Code><Message>${message}</Message></Error>`;
  response.writeHead(status, {
    'content-type': 'application/xml',
    'content-length': String(method === 'HEAD' ? 0 : Buffer.byteLength(body)),
  });
  response.end(method === 'HEAD' ? undefined : body);
}

/** `bytes=a-b`, `bytes=a-`, `bytes=-n` para um objeto de `total` bytes; `null` se o intervalo não existe. */
export function parseRange(
  header: string,
  total: number,
): { start: number; end: number } | null | 'ignore' {
  const m = /^bytes=(\d*)-(\d*)$/.exec(header.trim());
  if (!m) return 'ignore'; // formato que o S3 também ignora (e responde o objeto inteiro)
  const [, a, b] = m as unknown as [string, string, string];
  if (a === '' && b === '') return 'ignore';
  if (a === '') {
    const suffix = Number(b);
    if (suffix === 0) return null;
    return { start: Math.max(0, total - suffix), end: total - 1 };
  }
  const start = Number(a);
  const end = b === '' ? total - 1 : Math.min(Number(b), total - 1);
  if (start >= total || end < start) return null;
  return { start, end };
}

const sleep = (ms: number): Promise<void> => new Promise((resolve) => setTimeout(resolve, ms));

export async function startFakeR2Service(options: FakeR2ServiceOptions): Promise<FakeR2Service> {
  const log = options.logger ?? noopLogger;
  const fake = options.server ?? new FakeR2({ bucket: options.bucket });

  const http: Server = createServer((request, response) => {
    void handle(request, response).catch((error: unknown) => {
      log.error({ erro: (error as Error).message }, 'falha no R2 falso');
      if (!response.headersSent) sendJson(response, 500, { error: 'erro interno do R2 falso' });
      else response.end();
    });
  });

  async function control(
    request: IncomingMessage,
    response: ServerResponse,
    method: string,
    url: URL,
  ): Promise<boolean> {
    const reply = (status: number, body: unknown): true => {
      sendJson(response, status, body);
      return true;
    };
    const path = url.pathname;
    if (method === 'GET') {
      switch (path) {
        case '/healthz':
          return reply(200, { status: 'ok' });
        case '/__fake/objects':
          return reply(
            200,
            fake.objects().map(({ bytes, ...rest }) => ({ ...rest, bytes: bytes.byteLength })),
          );
        case '/__fake/requests':
          return reply(200, fake.requests());
        case '/__fake/config':
          return reply(200, fake.settings);
        case '/__fake/raw': {
          const object = fake.object(url.searchParams.get('key') ?? '');
          if (!object) return reply(404, { error: 'objeto inexistente' });
          response.writeHead(200, {
            'content-type': object.contentType,
            'content-length': String(object.bytes.byteLength),
          });
          response.end(Buffer.from(object.bytes));
          return true;
        }
        default:
          return false;
      }
    }
    if (method === 'POST' && path === '/__fake/config') {
      let body: unknown;
      try {
        const text = (await readBody(request, MAX_CONTROL_BODY)).toString('utf8');
        body = text.trim() === '' ? {} : JSON.parse(text);
      } catch {
        return reply(400, { error: 'o corpo não é JSON' });
      }
      const parsed = FakeR2SettingsPatch.safeParse(body);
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
      sendJson(response, 403, { error: 'o R2 falso só atende a rede interna' });
      return;
    }
    const url = new URL(request.url ?? '/', 'http://fake-r2.internal');
    const method = request.method ?? 'GET';
    if (await control(request, response, method, url)) return;

    const delay = fake.settings.delayMs;
    if (delay > 0) await sleep(delay);

    const rawPath = (request.url ?? '/').split('?')[0] as string;
    const rawQuery = (request.url ?? '').includes('?')
      ? (request.url as string).slice((request.url as string).indexOf('?') + 1)
      : '';
    const headers: Record<string, string | undefined> = {};
    for (const [name, value] of Object.entries(request.headers))
      headers[name] = Array.isArray(value) ? value.join(', ') : value;

    const finish = (
      status: number,
      accessKeyId: string | null,
      extra: { unsignedPayload?: boolean } = {},
    ): void => {
      fake.record({ method, path: rawPath, accessKeyId, status, ...extra });
    };

    // DELETE não existe (INV-006), com ou sem assinatura: a tentativa só fica no registro.
    if (method === 'DELETE') {
      finish(405, null);
      sendError(
        response,
        method,
        405,
        'MethodNotAllowed',
        'O Alfred nunca apaga arquivos (INV-006)',
      );
      return;
    }

    const auth = verifySigV4(
      { method, path: rawPath, rawQuery, headers },
      (id) => fake.secretFor(id),
      fake.now(),
    );
    if (!auth.ok) {
      finish(403, null);
      sendError(response, method, 403, auth.code, 'a assinatura não confere');
      return;
    }
    const permission = fake.permissionOf(auth.accessKeyId);
    const prefix = `/${fake.bucket}/`;
    if (!rawPath.startsWith(prefix) || rawPath.length === prefix.length) {
      finish(404, auth.accessKeyId);
      sendError(response, method, 404, 'NoSuchBucket', 'o bucket não existe');
      return;
    }
    let key: string;
    try {
      key = decodeURIComponent(rawPath.slice(prefix.length));
    } catch {
      finish(400, auth.accessKeyId);
      sendError(response, method, 400, 'InvalidURI', 'chave inválida');
      return;
    }
    if (key.split('/').some((segment) => segment === '' || segment === '.' || segment === '..')) {
      finish(400, auth.accessKeyId);
      sendError(response, method, 400, 'InvalidURI', 'chave inválida');
      return;
    }

    if (method === 'PUT') {
      if (permission !== 'write') {
        finish(403, auth.accessKeyId);
        request.resume();
        sendError(response, method, 403, 'AccessDenied', 'esta chave não pode escrever');
        return;
      }
      const refused = fake.takePutFailure();
      if (refused !== null) {
        finish(refused, auth.accessKeyId);
        request.resume();
        sendError(
          response,
          method,
          refused,
          refused === 429 || refused === 503 ? 'SlowDown' : 'InternalError',
          'falha programada da falsa',
        );
        return;
      }
      let body: Buffer;
      try {
        body = await readBody(request, MAX_OBJECT_BYTES);
      } catch {
        finish(400, auth.accessKeyId);
        sendError(response, method, 400, 'EntityTooLarge', 'corpo grande demais');
        return;
      }
      const unsigned = auth.payloadHash === 'UNSIGNED-PAYLOAD';
      if (!unsigned && createHash('sha256').update(body).digest('hex') !== auth.payloadHash) {
        finish(400, auth.accessKeyId);
        sendError(
          response,
          method,
          400,
          'XAmzContentSHA256Mismatch',
          'o corpo não confere com o sha256 assinado',
        );
        return;
      }
      const contentType = headers['content-type'] ?? 'binary/octet-stream';
      const object = fake.put(key, body, contentType, auth.accessKeyId, fake.takeTruncation());
      finish(200, auth.accessKeyId, { unsignedPayload: unsigned });
      response.writeHead(200, { etag: object.etag, 'content-length': '0' });
      response.end();
      return;
    }

    if (method === 'HEAD' || method === 'GET') {
      const object = fake.object(key);
      if (!object) {
        finish(404, auth.accessKeyId);
        sendError(response, method, 404, 'NoSuchKey', 'o objeto não existe');
        return;
      }
      const total = object.bytes.byteLength;
      const base = {
        'content-type': object.contentType,
        etag: object.etag,
        'accept-ranges': 'bytes',
        'last-modified': new Date(object.putAt).toUTCString(),
      };
      const wanted =
        method === 'GET' && headers.range !== undefined
          ? parseRange(headers.range, total)
          : 'ignore';
      if (wanted === null) {
        finish(416, auth.accessKeyId);
        response.writeHead(416, {
          'content-type': 'application/xml',
          'content-range': `bytes */${total}`,
        });
        response.end(
          '<?xml version="1.0" encoding="UTF-8"?><Error><Code>InvalidRange</Code><Message>intervalo fora do objeto</Message></Error>',
        );
        return;
      }
      if (wanted !== 'ignore') {
        const part = object.bytes.subarray(wanted.start, wanted.end + 1);
        finish(206, auth.accessKeyId);
        response.writeHead(206, {
          ...base,
          'content-length': String(part.byteLength),
          'content-range': `bytes ${wanted.start}-${wanted.end}/${total}`,
        });
        response.end(Buffer.from(part));
        return;
      }
      finish(200, auth.accessKeyId);
      response.writeHead(200, { ...base, 'content-length': String(total) });
      response.end(method === 'HEAD' ? undefined : Buffer.from(object.bytes));
      return;
    }

    finish(405, auth.accessKeyId);
    sendError(response, method, 405, 'MethodNotAllowed', 'método não suportado pela falsa');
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
    server: fake,
    close() {
      return new Promise<void>((resolve, reject) => {
        http.close((error) => (error ? reject(error) : resolve()));
        http.closeAllConnections();
      });
    },
  };
}
