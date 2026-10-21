/**
 * O serviço `fake-winninghunter` (ADR-044 §4; mesmo desenho do `fake-shopify`/`fake-ultravox`, ADR-037): o WinningHunter FALSO atrás
 * de HTTP, para que os processos da pilha (o agendador que abre um lote, o teste que faz o papel do A1/A2) vejam as MESMAS buscas,
 * como veriam as da conta de verdade. Fala o MESMO protocolo que o cliente espera (chave em `X-API-Key`, rotas `/v1/search` e
 * `/v1/credits`).
 *
 * Só existe em desenvolvimento e teste (INV-013): nunca roda com `CONNECTORS_MODE=real`, não está em `compose.prod.yml`, só atende a
 * rede interna e só confere uma chave constante e claramente falsa. Rotas:
 *  - `POST /v1/search`        o mesmo protocolo (chave em `X-API-Key`); devolve `{ results: [...linhas de rede...] }`;
 *  - `GET  /v1/credits`       o saldo (`check_credits`, D-05);
 *  - `POST /__fake/faults`    a(s) próxima(s) chamada(s) falha(m) (`http`, `network` ou `bad_body`);
 *  - `POST /__fake/reset`     repõe o crédito e esquece as faltas e o registro das buscas;
 *  - `POST /__fake/rows`      troca o catálogo que as buscas devolvem (`{ rows: [...linhas de rede...] }`);
 *  - `POST /__fake/credits`   define o crédito que sobrou (`{ credits }`);
 *  - `GET  /__fake/state`     o crédito e as buscas que chegaram, para o teste conferir (a verdade independente do Alfred);
 *  - `GET  /healthz`          o Compose confere se subiu.
 */
import { createServer, type IncomingMessage, type Server, type ServerResponse } from 'node:http';
import type { AddressInfo } from 'node:net';
import { z } from 'zod';
import { noopLogger, type Logger } from '../../../lib/logger';
import { isInternalAddress } from '../../shopify/fake/service';
import { WinningHunterError } from '../errors';
import type { WinningHunterSearchQuery } from '../reader';
import {
  FAKE_WINNINGHUNTER_API_KEY,
  WH_CREDITS_PATH,
  WH_MAX_RESULTS,
  WH_SEARCH_KINDS,
  WH_SEARCH_PATH,
} from '../version';
import { FakeWinningHunter } from './server';

const MAX_BODY_BYTES = 256 * 1024;

const SearchBody = z.strictObject({
  kind: z.enum(WH_SEARCH_KINDS),
  terms: z.string().min(1).max(200),
  market: z.string().regex(/^[A-Za-z]{2}$/),
  limit: z.number().int().min(1).max(WH_MAX_RESULTS),
});

const RowsBody = z.strictObject({ rows: z.array(z.record(z.string(), z.unknown())).max(500) });
const CreditsBody = z.strictObject({ credits: z.number().int().min(0).max(1_000_000) });

const FaultBody = z.strictObject({
  kind: z.enum(['http', 'network', 'bad_body']),
  status: z.number().int().min(400).max(599).optional(),
  times: z.number().int().min(1).max(50).default(1),
});

export interface FakeWinningHunterServiceOptions {
  server?: FakeWinningHunter;
  host?: string;
  /** `0` escolhe uma porta livre (os testes). */
  port?: number;
  logger?: Logger;
}

export interface FakeWinningHunterService {
  /** `http://host:porta` onde o WinningHunter atende. */
  url: string;
  server: FakeWinningHunter;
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

export async function startFakeWinningHunterService(
  options: FakeWinningHunterServiceOptions = {},
): Promise<FakeWinningHunterService> {
  const log = options.logger ?? noopLogger;
  const server = options.server ?? new FakeWinningHunter();

  const http: Server = createServer((request, response) => {
    void handle(request, response).catch((error: unknown) => {
      log.error({ erro: (error as Error).message }, 'falha no WinningHunter falso');
      if (!response.headersSent)
        send(response, 500, { error: 'erro interno do WinningHunter falso' });
      else response.end();
    });
  });

  async function handle(request: IncomingMessage, response: ServerResponse): Promise<void> {
    if (!isInternalAddress(request.socket.remoteAddress)) {
      send(response, 403, { error: 'o WinningHunter falso só atende a rede interna' });
      return;
    }
    const url = new URL(request.url ?? '/', 'http://fake-winninghunter.internal');
    const method = request.method ?? 'GET';

    if (method === 'GET' && url.pathname === '/healthz') {
      send(response, 200, { status: 'ok' });
      return;
    }

    const authed = request.headers['x-api-key'] === FAKE_WINNINGHUNTER_API_KEY;

    if (method === 'POST' && url.pathname === WH_SEARCH_PATH) {
      if (!authed) {
        send(response, 401, { detail: 'chave de pesquisa inválida' });
        return;
      }
      const parsed = SearchBody.safeParse(parseJson(await readBody(request)));
      if (!parsed.success) {
        send(response, 400, { detail: 'a busca foge do contrato' });
        return;
      }
      try {
        const rows = server.searchWire(parsed.data as WinningHunterSearchQuery);
        send(response, 200, { results: rows });
      } catch (error) {
        fail(error, request, response);
      }
      return;
    }

    if (method === 'GET' && url.pathname === WH_CREDITS_PATH) {
      if (!authed) {
        send(response, 401, { detail: 'chave de pesquisa inválida' });
        return;
      }
      try {
        const credits = await server.checkCredits();
        send(response, 200, credits);
      } catch (error) {
        fail(error, request, response);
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
    if (method === 'POST' && url.pathname === '/__fake/rows') {
      const parsed = RowsBody.safeParse(parseJson(await readBody(request)));
      if (!parsed.success) {
        send(response, 422, { errors: parsed.error.issues.map((i) => i.message) });
        return;
      }
      server.setRows(parsed.data.rows);
      send(response, 200, { rows: parsed.data.rows.length });
      return;
    }
    if (method === 'POST' && url.pathname === '/__fake/credits') {
      const parsed = CreditsBody.safeParse(parseJson(await readBody(request)));
      if (!parsed.success) {
        send(response, 422, { errors: parsed.error.issues.map((i) => i.message) });
        return;
      }
      server.setCredits(parsed.data.credits);
      send(response, 200, { credits: parsed.data.credits });
      return;
    }
    if (method === 'GET' && url.pathname === '/__fake/state') {
      send(response, 200, { credits: server.credits, queries: server.queries });
      return;
    }
    if (method === 'POST' && url.pathname === '/__fake/reset') {
      server.reset();
      send(response, 200, { ok: true });
      return;
    }
    send(response, 404, { error: 'Not Found' });
  }

  // Uma falta injetada traduzida para o fio: rede → derruba a conexão; bad_body → 2xx fora do contrato; o resto → o status.
  function fail(error: unknown, request: IncomingMessage, response: ServerResponse): void {
    if (error instanceof WinningHunterError && error.reason === 'network') {
      request.socket.destroy();
      return;
    }
    if (error instanceof WinningHunterError && error.reason === 'bad_response') {
      send(response, 200, '"isto não é o que o WinningHunter devolve"');
      return;
    }
    const status =
      error instanceof WinningHunterError && error.status !== null ? error.status : 400;
    send(response, status, { detail: 'pedido recusado' });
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
