/**
 * O serviço `fake-shopify` (ADR-037): a Shopify FALSA atrás de HTTP, para que vários processos (o agendador que lê, o executor
 * que lê e escreve, o dono "no admin") vejam a MESMA loja, como veriam a de verdade.
 *
 * Só existe em desenvolvimento e teste (INV-013): nunca roda com `CONNECTORS_MODE=real`, não está em `compose.prod.yml`, e só
 * atende conexões da rede interna. Rotas:
 *  - `POST /admin/api/<versão>/graphql.json`  o mesmo protocolo da loja (token no cabeçalho, custo, `ACCESS_DENIED`...);
 *  - `POST /admin/oauth/access_token`         a troca de Client ID + secret por token (ADR-058);
 *  - `GET  /__fake/requests`                  tudo o que a loja recebeu (tipo, app, campos de raiz; nunca o token);
 *  - `GET  /__fake/products/:id`              o produto como está agora;
 *  - `POST /__fake/products/:id`              alguém edita "no admin da loja" (prova a deriva, ADR-036 ponto 7);
 *  - `GET  /__fake/counts`                    os números da loja (sem HTML, sem texto...);
 *  - `GET  /healthz`                          o Compose confere se subiu.
 *
 * Depois de qualquer escrita (do executor ou do "admin"), a loja AVISA o Alfred como a Shopify avisa: entrega o webhook
 * `products/update` assinado com HMAC-SHA256 do client secret e o corpo mínimo (`admin_graphql_api_id`, `updated_at`). É assim
 * que o espelho do catálogo se corrige pelo caminho de produção (webhook → Ledger → sincronizador), sem código de teste no
 * meio. A entrega nunca bloqueia a resposta da escrita.
 */
import { randomUUID } from 'node:crypto';
import { createServer, type IncomingMessage, type Server, type ServerResponse } from 'node:http';
import type { AddressInfo } from 'node:net';
import { z } from 'zod';
import { noopLogger, type Logger } from '../../../lib/logger';
import { signWebhookBody } from '../webhook';
import { SHOPIFY_API_VERSION } from '../version';
import type { FixtureProduct } from './fixture';
import { FAKE_RUNTIME_BUCKET, FakeShopifyServer } from './server';
import { FAKE_SHOP_DOMAIN, productGid } from './store';

const MAX_BODY_BYTES = 2 * 1024 * 1024;

export interface WebhookTarget {
  /** A origem do `alfred-api` (por exemplo `http://127.0.0.1:3001`). O caminho é o da Shopify: `/webhooks/shopify/<slug>`. */
  url: string;
  /** O client secret com que a loja assina (o mesmo `SHOPIFY_CLIENT_SECRET` do `alfred-api`). */
  secret: string;
}

export interface WebhookDelivery {
  at: string;
  productGid: string;
  /** O status HTTP que o Alfred respondeu; `null` se a entrega nem chegou. */
  status: number | null;
}

export interface FakeShopifyServiceOptions {
  server?: FakeShopifyServer;
  host?: string;
  /** `0` escolhe uma porta livre (os testes). */
  port?: number;
  webhook?: WebhookTarget;
  logger?: Logger;
  /** O `fetch` de verdade para entregar o webhook; os testes trocam. */
  fetch?: typeof fetch;
}

export interface FakeShopifyService {
  /** `http://host:porta` onde a loja atende. */
  url: string;
  server: FakeShopifyServer;
  /** As entregas de webhook já tentadas, da mais antiga para a mais nova. */
  deliveries: WebhookDelivery[];
  /** Resolve quando todas as entregas pendentes terminaram (os testes esperam por isto em vez de dormir). */
  idle(): Promise<void>;
  close(): Promise<void>;
}

/** Loopback ou rede privada (as redes do Docker e da Tailscale): a loja falsa não atende a internet. */
export function isInternalAddress(address: string | undefined): boolean {
  if (!address) return false;
  const a = address.startsWith('::ffff:') ? address.slice(7) : address;
  if (a === '::1' || a === '127.0.0.1') return true;
  if (/^127\./.test(a) || /^10\./.test(a) || /^192\.168\./.test(a)) return true;
  const private172 = /^172\.(\d{1,3})\./.exec(a);
  if (private172 && Number(private172[1]) >= 16 && Number(private172[1]) <= 31) return true;
  if (/^169\.254\./.test(a)) return true;
  return /^f[cd][0-9a-f]{2}:/i.test(a) || /^fe80:/i.test(a);
}

const AdminEdit = z.strictObject({
  descriptionHtml: z.string().max(MAX_BODY_BYTES).optional(),
  description: z.string().max(MAX_BODY_BYTES).optional(),
  title: z.string().min(1).max(500).optional(),
  tags: z.array(z.string().max(255)).max(250).optional(),
  seoTitle: z.string().max(255).nullable().optional(),
  seoDescription: z.string().max(255).nullable().optional(),
  status: z.enum(['ACTIVE', 'DRAFT', 'ARCHIVED']).optional(),
});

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
  const text = typeof body === 'string' ? body : JSON.stringify(body);
  response.writeHead(status, { 'content-type': 'application/json' });
  response.end(text);
}

export async function startFakeShopifyService(
  options: FakeShopifyServiceOptions = {},
): Promise<FakeShopifyService> {
  const log = options.logger ?? noopLogger;
  const deliver = options.fetch ?? fetch;
  const server = options.server ?? new FakeShopifyServer({ bucket: FAKE_RUNTIME_BUCKET });
  const deliveries: WebhookDelivery[] = [];
  const pending = new Set<Promise<void>>();

  async function sendWebhook(product: FixtureProduct): Promise<void> {
    const target = options.webhook;
    if (!target) return;
    const gid = productGid(product.numericId);
    const body = JSON.stringify({ admin_graphql_api_id: gid, updated_at: product.updatedAt });
    let status: number | null = null;
    try {
      const response = await deliver(new URL('/webhooks/shopify/products-update', target.url), {
        method: 'POST',
        headers: {
          'content-type': 'application/json',
          'x-shopify-topic': 'products/update',
          'x-shopify-shop-domain': FAKE_SHOP_DOMAIN,
          'x-shopify-webhook-id': randomUUID(),
          'x-shopify-api-version': SHOPIFY_API_VERSION,
          'x-shopify-hmac-sha256': signWebhookBody(body, target.secret),
        },
        body,
        redirect: 'error',
        signal: AbortSignal.timeout(10_000),
      });
      status = response.status;
      if (!response.ok)
        log.warn({ status, produto: gid }, 'o Alfred recusou o webhook da loja falsa');
    } catch (error) {
      log.warn(
        { erro: (error as Error).message, produto: gid },
        'não deu para entregar o webhook da loja falsa',
      );
    }
    deliveries.push({ at: new Date().toISOString(), productGid: gid, status });
  }

  const notify = (product: FixtureProduct): void => {
    const job = sendWebhook(product).finally(() => pending.delete(job));
    pending.add(job);
  };
  server.onProductUpdated = notify;

  const http: Server = createServer((request, response) => {
    void handle(request, response).catch((error: unknown) => {
      log.error({ erro: (error as Error).message }, 'falha na loja falsa');
      if (!response.headersSent) send(response, 500, { errors: 'erro interno da loja falsa' });
      else response.end();
    });
  });

  async function handle(request: IncomingMessage, response: ServerResponse): Promise<void> {
    if (!isInternalAddress(request.socket.remoteAddress)) {
      send(response, 403, { errors: 'a loja falsa só atende a rede interna' });
      return;
    }
    const url = new URL(request.url ?? '/', 'http://fake-shopify.internal');
    const method = request.method ?? 'GET';

    if (method === 'GET' && url.pathname === '/healthz') {
      send(response, 200, { status: 'ok' });
      return;
    }

    if (
      method === 'POST' &&
      /^\/admin\/api\/[0-9]{4}-[0-9]{2}\/graphql\.json$/.test(url.pathname)
    ) {
      const body = await readBody(request);
      const answer = await server.fetch(`https://${FAKE_SHOP_DOMAIN}${url.pathname}`, {
        method,
        headers: {
          'x-shopify-access-token': String(request.headers['x-shopify-access-token'] ?? ''),
        },
        body,
      });
      response.writeHead(answer.status, {
        'content-type': answer.headers.get('content-type') ?? 'application/json',
      });
      response.end(await answer.text());
      return;
    }

    if (method === 'POST' && url.pathname === '/admin/oauth/access_token') {
      const body = await readBody(request);
      const answer = await server.fetch(`https://${FAKE_SHOP_DOMAIN}${url.pathname}`, {
        method,
        headers: { 'content-type': String(request.headers['content-type'] ?? '') },
        body,
      });
      response.writeHead(answer.status, { 'content-type': 'application/json' });
      response.end(await answer.text());
      return;
    }

    if (method === 'GET' && url.pathname === '/__fake/requests') {
      send(response, 200, server.requests);
      return;
    }
    if (method === 'GET' && url.pathname === '/__fake/counts') {
      send(response, 200, server.store.counts());
      return;
    }
    const productRoute = /^\/__fake\/products\/(\d+)$/.exec(url.pathname);
    if (productRoute) {
      const numericId = Number(productRoute[1]);
      const current = server.store.get(numericId);
      if (!current) {
        send(response, 404, { errors: 'produto desconhecido' });
        return;
      }
      if (method === 'GET') {
        send(response, 200, current);
        return;
      }
      if (method === 'POST') {
        const parsed = AdminEdit.safeParse(JSON.parse((await readBody(request)) || '{}'));
        if (!parsed.success) {
          send(response, 422, { errors: parsed.error.issues.map((i) => i.message) });
          return;
        }
        // O que o dono faria no admin da loja: sem passar pelo conector, e a loja avisa como avisa sempre.
        const patch = Object.fromEntries(
          Object.entries(parsed.data).filter(([, value]) => value !== undefined),
        );
        const updated = server.store.update(numericId, patch);
        notify(updated);
        send(response, 200, updated);
        return;
      }
    }
    send(response, 404, { errors: 'Not Found' });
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
    deliveries,
    async idle() {
      while (pending.size > 0) await Promise.allSettled([...pending]);
    },
    close() {
      return new Promise<void>((resolve, reject) => {
        http.close((error) => (error ? reject(error) : resolve()));
        http.closeAllConnections();
      });
    },
  };
}
