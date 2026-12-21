/**
 * O serviço `fake-meta-social` (M15; ADR-073 ponto 6; T-1611): a Meta das DMs FALSA atrás de HTTP, para o e2e. O `alfred-executor` (o X6) fala
 * com ela pelo MESMO adaptador HTTP da Meta de verdade (`createMetaSocialWriter`, com `fakeOrigin`), e o teste confere aqui o que chegou: a
 * verdade independente do que o Alfred diz ter enviado.
 *
 * Só existe em desenvolvimento e teste (INV-013): nunca roda com `CONNECTORS_MODE=real`, não está em `compose.prod.yml` e só atende a rede
 * interna. Não guarda token: confere a forma do `Bearer` e anota os 4 últimos caracteres (o teste prova que o token do cofre foi o usado).
 *  - `POST /<versão>/<página>/messages`        a resposta privada (a DM);
 *  - `POST /<versão>/<comentário>/replies`     a resposta pública no Instagram (`/comments` na Página);
 *  - `GET  /<versão>/<conta-ig>/media`         as publicações da conta, paginadas (achar o id de um Reel pelo código do link, G-243);
 *  - `POST /__fake/media`                      o teste diz quais publicações a conta tem (`{ media: [{ id, shortcode }] }`, mais nova primeiro);
 *  - `POST /__fake/faults`                     a(s) próxima(s) DM(s) ou resposta(s) falha(m) (HTTP de erro ou corpo fora do contrato);
 *  - `POST /__fake/reset`                      volta ao estado de fábrica;
 *  - `GET  /__fake/state`                      as DMs e as respostas que chegaram;
 *  - `GET  /healthz`                           o Compose confere se subiu.
 */
import { createServer, type IncomingMessage, type Server, type ServerResponse } from 'node:http';
import type { AddressInfo } from 'node:net';
import { z } from 'zod';
import { noopLogger, type Logger } from '../../../lib/logger';
import { isInternalAddress } from '../../shopify/fake/service';
import { META_SOCIAL_GRAPH_VERSION } from '../version';

const MAX_BODY_BYTES = 64 * 1024;
const BEARER = /^Bearer ([A-Za-z0-9_-]{20,1024})$/;
const ID = /^[0-9]{1,40}(_[0-9]{1,40})?$/;

export interface FakeSocialDm {
  pageId: string;
  commentId: string;
  text: string;
  tokenLast4: string;
  at: string;
}
export interface FakeSocialReply {
  commentId: string;
  /** `replies` (Instagram) ou `comments` (Página). */
  edge: 'replies' | 'comments';
  text: string;
  id: string;
  tokenLast4: string;
  at: string;
}
export interface FakeSocialState {
  dms: FakeSocialDm[];
  replies: FakeSocialReply[];
  /** Pedidos recusados (sem token, versão errada, DM repetida), para o teste ver que nada passou por engano. */
  refused: { path: string; status: number; at: string }[];
  /** Quantas páginas da lista de publicações foram lidas (G-243). */
  mediaReads: number;
}

const Fault = z.strictObject({
  target: z.enum(['dm', 'reply', 'media']),
  kind: z.enum(['http', 'bad_body']),
  status: z.number().int().min(400).max(599).default(400),
  times: z.number().int().min(1).max(50).default(1),
});
type Fault = z.infer<typeof Fault>;

const DmBody = z.object({
  recipient: z.object({ comment_id: z.string().regex(ID) }),
  message: z.object({ text: z.string().min(1).max(2_000) }),
});
const ReplyBody = z.object({ message: z.string().min(1).max(2_000) });
export const FakeMedia = z.strictObject({
  media: z
    .array(
      z.strictObject({
        id: z.string().regex(ID),
        shortcode: z.string().regex(/^[A-Za-z0-9_-]{5,64}$/),
      }),
    )
    .max(2_000),
});
const PAGE_MAX = 50;

export class FakeMetaSocial {
  #dms: FakeSocialDm[] = [];
  #replies: FakeSocialReply[] = [];
  #refused: FakeSocialState['refused'] = [];
  #faults: Fault[] = [];
  #media: { id: string; shortcode: string }[] = [];
  #mediaReads = 0;

  reset(): void {
    this.#dms = [];
    this.#replies = [];
    this.#refused = [];
    this.#faults = [];
    this.#media = [];
    this.#mediaReads = 0;
  }

  state(): FakeSocialState {
    return {
      dms: [...this.#dms],
      replies: [...this.#replies],
      refused: [...this.#refused],
      mediaReads: this.#mediaReads,
    };
  }

  /** As publicações da conta, mais nova primeiro (as que o teste acrescenta entram na frente). */
  addMedia(media: { id: string; shortcode: string }[]): void {
    this.#media = [...media, ...this.#media];
  }

  /** `GET /<versão>/<conta-ig>/media?fields=id,shortcode&limit=&after=`: uma página, com o cursor da próxima. */
  listMedia(input: { path: string; authorization: string | undefined; query: URLSearchParams }): {
    status: number;
    body: unknown;
  } {
    const at = new Date().toISOString();
    const refuse = (status: number, message: string): { status: number; body: unknown } => {
      this.#refused.push({ path: input.path, status, at });
      return { status, body: { error: { message, type: 'FakeMetaSocial' } } };
    };
    const parts = input.path.split('/').filter(Boolean);
    if (parts.length !== 3 || parts[2] !== 'media') return refuse(404, 'rota desconhecida');
    const [version, node] = parts as [string, string, string];
    if (version !== META_SOCIAL_GRAPH_VERSION) return refuse(400, 'versão da Graph não fixada');
    if (BEARER.exec(input.authorization ?? '') === null) return refuse(401, 'sem token da Página');
    if (!ID.test(node)) return refuse(400, 'id fora da forma');
    const fault = this.#takeFault('media');
    if (fault?.kind === 'http') return refuse(fault.status, 'falha injetada');
    if (fault?.kind === 'bad_body') return { status: 200, body: { ok: true } };
    this.#mediaReads += 1;
    const limit = Math.min(Number(input.query.get('limit') ?? '25') || 25, PAGE_MAX);
    const after = input.query.get('after');
    const start = after !== null && /^c[0-9]{1,6}$/.test(after) ? Number(after.slice(1)) : 0;
    const data = this.#media.slice(start, start + limit);
    const end = start + data.length;
    return {
      status: 200,
      body: {
        data,
        paging:
          end < this.#media.length
            ? { cursors: { after: `c${end}` }, next: `${input.path}?after=c${end}` }
            : { cursors: {} },
      },
    };
  }

  injectFault(fault: Fault): void {
    this.#faults.push(fault);
  }

  #takeFault(target: Fault['target']): Fault | null {
    const index = this.#faults.findIndex((f) => f.target === target);
    if (index < 0) return null;
    const fault = this.#faults[index] as Fault;
    fault.times -= 1;
    if (fault.times <= 0) this.#faults.splice(index, 1);
    return fault;
  }

  /** Um pedido do adaptador: devolve o status e o corpo (JSON). */
  handle(input: { path: string; authorization: string | undefined; body: string }): {
    status: number;
    body: unknown;
  } {
    const at = new Date().toISOString();
    const refuse = (status: number, message: string): { status: number; body: unknown } => {
      this.#refused.push({ path: input.path, status, at });
      return { status, body: { error: { message, type: 'FakeMetaSocial' } } };
    };
    const parts = input.path.split('/').filter(Boolean);
    if (parts.length !== 3) return refuse(404, 'rota desconhecida');
    const [version, node, edge] = parts as [string, string, string];
    if (version !== META_SOCIAL_GRAPH_VERSION) return refuse(400, 'versão da Graph não fixada');
    const token = BEARER.exec(input.authorization ?? '')?.[1];
    if (token === undefined) return refuse(401, 'sem token da Página');
    if (!ID.test(node)) return refuse(400, 'id fora da forma');
    let json: unknown;
    try {
      json = JSON.parse(input.body);
    } catch {
      return refuse(400, 'corpo não é JSON');
    }
    const last4 = token.slice(-4);

    if (edge === 'messages') {
      const body = DmBody.safeParse(json);
      if (!body.success) return refuse(400, 'corpo da DM fora da forma');
      const fault = this.#takeFault('dm');
      if (fault?.kind === 'http') return refuse(fault.status, 'falha injetada');
      if (fault?.kind === 'bad_body') return { status: 200, body: { ok: true } };
      // A Meta só aceita UMA resposta privada por comentário.
      if (this.#dms.some((d) => d.commentId === body.data.recipient.comment_id)) {
        return refuse(400, 'este comentário já recebeu resposta privada');
      }
      this.#dms.push({
        pageId: node,
        commentId: body.data.recipient.comment_id,
        text: body.data.message.text,
        tokenLast4: last4,
        at,
      });
      return {
        status: 200,
        body: {
          recipient_id: `fake_r_${this.#dms.length}`,
          message_id: `m_fake_${this.#dms.length}`,
        },
      };
    }
    if (edge === 'replies' || edge === 'comments') {
      const body = ReplyBody.safeParse(json);
      if (!body.success) return refuse(400, 'corpo da resposta fora da forma');
      const fault = this.#takeFault('reply');
      if (fault?.kind === 'http') return refuse(fault.status, 'falha injetada');
      if (fault?.kind === 'bad_body') return { status: 200, body: { ok: true } };
      const id = String(9_100_000_000 + this.#replies.length + 1);
      this.#replies.push({
        commentId: node,
        edge,
        text: body.data.message,
        id,
        tokenLast4: last4,
        at,
      });
      return { status: 200, body: { id } };
    }
    return refuse(404, 'rota desconhecida');
  }
}

export interface FakeMetaSocialService {
  url: string;
  server: FakeMetaSocial;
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
  response.end(JSON.stringify(body));
}

export async function startFakeMetaSocialService(
  options: { server?: FakeMetaSocial; host?: string; port?: number; logger?: Logger } = {},
): Promise<FakeMetaSocialService> {
  const log = options.logger ?? noopLogger;
  const server = options.server ?? new FakeMetaSocial();

  async function handle(request: IncomingMessage, response: ServerResponse): Promise<void> {
    if (!isInternalAddress(request.socket.remoteAddress)) {
      send(response, 403, { error: 'a Meta falsa só atende a rede interna' });
      return;
    }
    const url = new URL(request.url ?? '/', 'http://fake-meta-social.internal');
    const method = request.method ?? 'GET';
    if (method === 'GET' && url.pathname === '/healthz')
      return send(response, 200, { status: 'ok' });
    if (method === 'GET' && url.pathname === '/__fake/state')
      return send(response, 200, server.state());
    if (method === 'POST' && url.pathname === '/__fake/reset') {
      server.reset();
      return send(response, 200, { ok: true });
    }
    if (method === 'POST' && url.pathname === '/__fake/faults') {
      const raw = await readBody(request);
      const parsed = Fault.safeParse(raw.trim() === '' ? {} : JSON.parse(raw));
      if (!parsed.success)
        return send(response, 422, { errors: parsed.error.issues.map((i) => i.message) });
      server.injectFault(parsed.data);
      return send(response, 200, { queued: parsed.data.times });
    }
    if (method === 'POST' && url.pathname === '/__fake/media') {
      const raw = await readBody(request);
      const parsed = FakeMedia.safeParse(raw.trim() === '' ? {} : JSON.parse(raw));
      if (!parsed.success)
        return send(response, 422, { errors: parsed.error.issues.map((i) => i.message) });
      server.addMedia(parsed.data.media);
      return send(response, 200, { added: parsed.data.media.length });
    }
    if (method === 'GET') {
      const reply = server.listMedia({
        path: url.pathname,
        authorization: request.headers.authorization,
        query: url.searchParams,
      });
      return send(response, reply.status, reply.body);
    }
    if (method !== 'POST') return send(response, 405, { error: 'só GET e POST' });
    const reply = server.handle({
      path: url.pathname,
      authorization: request.headers.authorization,
      body: await readBody(request),
    });
    send(response, reply.status, reply.body);
  }

  const http: Server = createServer((request, response) => {
    void handle(request, response).catch((error: unknown) => {
      log.error({ erro: (error as Error).message }, 'falha na Meta falsa das DMs');
      if (!response.headersSent) send(response, 500, { error: 'erro interno da Meta falsa' });
      else response.end();
    });
  });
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
