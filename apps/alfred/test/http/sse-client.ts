/**
 * Cliente SSE de teste, por HTTP de verdade (o `inject` do Fastify não entrega quadros em tempo real). Lê o fluxo
 * como o `EventSource` do navegador leria: quadros separados por linha em branco, campos `id`, `event`, `data`,
 * `retry` e comentários (`:`).
 */
import { request as httpRequest, type IncomingMessage } from 'node:http';
import type { AddressInfo } from 'node:net';
import type { StreamEvent } from '@homefy/contracts';
import { SESSION_COOKIE } from '../../src/auth/sessions';
import { sleep } from '../helpers';
import type { TestApp } from './app';

export interface SseFrame {
  id?: string;
  event?: string;
  data?: string;
  retry?: string;
  comment?: string;
}

export interface SseOptions {
  cookie?: string | undefined;
  lastEventId?: number | string | undefined;
  query?: string | undefined;
}

export class SseClient {
  readonly frames: SseFrame[] = [];
  status = 0;
  headers: IncomingMessage['headers'] = {};
  ended = false;
  #res: IncomingMessage | null = null;
  #buffer = '';
  readonly #abort = new AbortController();

  /** Os eventos do Ledger recebidos (ignora comentários e quadros de controle). */
  get events(): StreamEvent[] {
    return this.frames
      .filter((f) => f.data !== undefined && f.event !== 'resync')
      .map((f) => JSON.parse(f.data as string) as StreamEvent);
  }
  get seqs(): number[] {
    return this.events.map((e) => e.seq);
  }
  get comments(): string[] {
    return this.frames.flatMap((f) => (f.comment === undefined ? [] : [f.comment]));
  }

  static async connect(t: TestApp, options: SseOptions = {}): Promise<SseClient> {
    const port = (t.app.server.address() as AddressInfo | null)?.port;
    if (!port) throw new Error('o servidor de teste não está escutando (use t.app.listen)');
    const client = new SseClient();
    await new Promise<void>((resolve, reject) => {
      const req = httpRequest(
        {
          host: '127.0.0.1',
          port,
          path: `/api/stream${options.query ? `?${options.query}` : ''}`,
          method: 'GET',
          signal: client.#abort.signal,
          headers: {
            accept: 'text/event-stream',
            ...(options.cookie ? { cookie: `${SESSION_COOKIE}=${options.cookie}` } : {}),
            ...(options.lastEventId === undefined
              ? {}
              : { 'last-event-id': String(options.lastEventId) }),
          },
        },
        (res) => {
          client.#res = res;
          client.status = res.statusCode ?? 0;
          client.headers = res.headers;
          res.setEncoding('utf8');
          res.on('data', (chunk: string) => client.#feed(chunk));
          res.on('end', () => {
            client.ended = true;
          });
          res.on('close', () => {
            client.ended = true;
          });
          res.on('error', () => {
            client.ended = true;
          });
          resolve();
        },
      );
      req.on('error', (error) => {
        if (client.#abort.signal.aborted) return;
        reject(error);
      });
      req.end();
    });
    return client;
  }

  #feed(chunk: string): void {
    this.#buffer += chunk;
    let at: number;
    while ((at = this.#buffer.indexOf('\n\n')) !== -1) {
      const raw = this.#buffer.slice(0, at);
      this.#buffer = this.#buffer.slice(at + 2);
      const frame: SseFrame = {};
      for (const line of raw.split('\n')) {
        if (line.startsWith(':')) frame.comment = line.slice(1).trim();
        else {
          const colon = line.indexOf(':');
          const field = colon === -1 ? line : line.slice(0, colon);
          const value = colon === -1 ? '' : line.slice(colon + 1).replace(/^ /, '');
          if (field === 'id' || field === 'event' || field === 'data' || field === 'retry')
            frame[field] = value;
        }
      }
      this.frames.push(frame);
    }
  }

  /** Espera uma condição sobre o que já chegou. */
  async waitFor(
    what: string,
    predicate: (c: SseClient) => boolean,
    timeoutMs = 8_000,
  ): Promise<void> {
    const deadline = Date.now() + timeoutMs;
    while (!predicate(this)) {
      if (Date.now() > deadline) {
        throw new Error(
          `tempo esgotado esperando: ${what}\nquadros: ${JSON.stringify(this.frames.slice(-6))}`,
        );
      }
      await sleep(20);
    }
  }

  /** Corta a conexão como uma queda de rede (sem aviso ao servidor). */
  drop(): void {
    this.#abort.abort();
    this.#res?.destroy();
    this.ended = true;
  }
}
