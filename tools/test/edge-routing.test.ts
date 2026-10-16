/**
 * O Caddy de borda (T-009, INV-024): o teste sobe o Caddy REAL (a imagem de produção, fixada por digest) com as MESMAS
 * rotas de `infra/caddy/routes.caddy`, só trocando os endereços dos sites, e dois servidores de mentira no lugar da
 * Alfred e do Jarvis. Prova o que a internet alcança (só os três prefixos), o que só a Tailscale alcança, e que o
 * SSE passa sem buffer.
 *
 * Precisa de Docker. Sem Docker o teste é pulado (o CI tem). `CADDY_IMAGE` troca a imagem (ex.: um espelho do registro).
 */
import { execFileSync, spawnSync } from 'node:child_process';
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import http, { type IncomingHttpHeaders } from 'node:http';
import type { AddressInfo } from 'node:net';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { REPO_ROOT } from './helpers';

const hasDocker = (): boolean => spawnSync('docker', ['version'], { stdio: 'ignore' }).status === 0;
const IMAGE =
  process.env.CADDY_IMAGE ??
  /\$\{CADDY_IMAGE:-([^}]+)\}/.exec(
    readFileSync(join(REPO_ROOT, 'infra/compose.prod.yml'), 'utf8'),
  )?.[1] ??
  'caddy:2';

interface Seen {
  upstream: 'alfred' | 'jarvis';
  /** `x-test-id` da requisição que originou o registro: cada teste só olha as suas, mesmo que uma atrasada chegue depois. */
  id: string;
  method: string;
  path: string;
  /** O corpo da requisição chegou inteiro ao upstream. */
  completed: boolean;
  /** A conexão do upstream já fechou (terminou ou foi cortada). */
  closed: boolean;
}
const seen: Seen[] = [];

function stub(upstream: 'alfred' | 'jarvis'): Promise<http.Server> {
  const server = http.createServer((req, res) => {
    const record: Seen = {
      upstream,
      id: String(req.headers['x-test-id'] ?? ''),
      method: req.method ?? '',
      path: req.url ?? '',
      completed: false,
      closed: false,
    };
    seen.push(record);
    req.on('end', () => {
      record.completed = true;
    });
    res.on('close', () => {
      record.closed = true;
    });

    if (upstream === 'alfred' && req.url === '/api/stream') {
      // SSE de mentira: um evento agora e outro 1,5 s depois.
      res.writeHead(200, { 'content-type': 'text/event-stream', 'cache-control': 'no-cache' });
      res.write('data: primeiro\n\n');
      setTimeout(() => {
        res.write('data: segundo\n\n');
        res.end();
      }, 1500);
      return;
    }
    // Só responde depois de ler o corpo inteiro. Um upstream que responde sem ler deixa a resposta ganhar a corrida contra o corte da
    // borda quando a máquina está carregada (o `Caddy` devolveria o 200 em vez do 413 de um corpo acima do teto).
    req.on('end', () => {
      res.writeHead(200, { 'content-type': 'text/plain' });
      res.end(`${upstream}:${req.url}`);
    });
    req.resume();
  });
  return new Promise((resolve) => server.listen(0, '127.0.0.1', () => resolve(server)));
}
const portOf = (server: http.Server): number => (server.address() as AddressInfo).port;

/** Requisição crua: o caminho vai exatamente como escrito (sem normalizar `..`) e o Host é escolhido. */
function request(
  port: number,
  host: string,
  path: string,
  options: { method?: string; body?: Buffer; id?: string } = {},
): Promise<{ status: number; body: string; headers: IncomingHttpHeaders; firstByteMs: number }> {
  return new Promise((resolve, reject) => {
    const started = Date.now();
    let answered = false;
    const req = http.request(
      {
        host: '127.0.0.1',
        port,
        path,
        // Uma conexão por requisição: depois de um corte no meio do corpo (413) a conexão não pode ser reaproveitada.
        agent: false,
        method: options.method ?? 'GET',
        headers: {
          host,
          ...(options.id ? { 'x-test-id': options.id } : {}),
          ...(options.body ? { 'content-length': options.body.length } : {}),
        },
      },
      (res) => {
        answered = true;
        let firstByteMs = -1;
        let body = '';
        res.on('data', (chunk: Buffer) => {
          if (firstByteMs < 0) firstByteMs = Date.now() - started;
          body += chunk.toString();
        });
        res.on('end', () =>
          resolve({ status: res.statusCode ?? 0, body, headers: res.headers, firstByteMs }),
        );
      },
    );
    // Se o servidor já respondeu (ex.: 413) e depois derrubou a conexão no meio do envio, vale a resposta.
    req.on('error', (e) => {
      if (!answered) reject(e);
    });
    req.end(options.body);
  });
}

describe.skipIf(!hasDocker())('borda (Caddy)', () => {
  let alfred: http.Server;
  let jarvis: http.Server;
  let dir: string;
  const containers: string[] = [];
  const PUBLIC = { host: 'publico.test', port: 18480 };
  const INTERNAL = { host: 'interno.test', port: 18481 };
  const DENIED = { host: 'interno.test', port: 18482 }; // mesmo site interno, mas só aceita outra faixa de IPs

  function startCaddy(name: string, env: Record<string, string>, caddyfile: string): void {
    const file = join(dir, `${name}.Caddyfile`);
    writeFileSync(file, caddyfile);
    const id = execFileSync(
      'docker',
      [
        'run',
        '--rm',
        '-d',
        '--network=host',
        '--name',
        `homefy-edge-${process.pid}-${name}`,
        '-v',
        `${file}:/etc/caddy/Caddyfile:ro`,
        '-v',
        `${join(REPO_ROOT, 'infra/caddy')}:/etc/caddy/caddy:ro`,
        ...Object.entries(env).flatMap(([k, v]) => ['-e', `${k}=${v}`]),
        IMAGE,
      ],
      { encoding: 'utf8' },
    ).trim();
    containers.push(id);
  }

  beforeAll(async () => {
    [alfred, jarvis] = await Promise.all([stub('alfred'), stub('jarvis')]);
    dir = mkdtempSync(join(tmpdir(), 'homefy-edge-'));
    const upstreams = {
      ALFRED_UPSTREAM: `127.0.0.1:${portOf(alfred)}`,
      JARVIS_UPSTREAM: `127.0.0.1:${portOf(jarvis)}`,
    };
    const global = '{\n\tauto_https off\n\tadmin off\n}\nimport /etc/caddy/caddy/routes.caddy\n';
    startCaddy(
      'borda',
      { ...upstreams, TAILNET_RANGES: '127.0.0.0/8' },
      `${global}http://${PUBLIC.host}:${PUBLIC.port} {\n\timport public_site\n}\n` +
        `http://${INTERNAL.host}:${INTERNAL.port} {\n\timport internal_site\n}\n`,
    );
    startCaddy(
      'negado',
      { ...upstreams, TAILNET_RANGES: '203.0.113.0/24' },
      `${global}http://${DENIED.host}:${DENIED.port} {\n\timport internal_site\n}\n`,
    );
    for (const port of [PUBLIC.port, DENIED.port]) {
      for (let i = 0; i < 100; i += 1) {
        try {
          await request(port, PUBLIC.host, '/');
          break;
        } catch {
          await new Promise((r) => setTimeout(r, 200));
        }
      }
    }
  }, 120_000);

  afterAll(async () => {
    for (const id of containers) spawnSync('docker', ['rm', '-f', id], { stdio: 'ignore' });
    alfred?.close();
    jarvis?.close();
    if (dir) rmSync(dir, { recursive: true, force: true });
  });

  let nextId = 0;
  const sleep = (ms: number): Promise<void> => new Promise((r) => setTimeout(r, ms));
  /** O corte na borda, do ponto de vista de quem manda: a conexão derrubada no meio do envio do corpo. */
  const isCut = (e: unknown): boolean =>
    ['ECONNRESET', 'EPIPE'].includes((e as NodeJS.ErrnoException | undefined)?.code ?? '');

  const reach = async (
    site: { host: string; port: number },
    path: string,
    options: Omit<NonNullable<Parameters<typeof request>[3]>, 'id'> & {
      tolerateCut?: boolean;
    } = {},
  ) => {
    const id = String(++nextId);
    const { tolerateCut, ...sent } = options;
    let res: Awaited<ReturnType<typeof request>> | undefined;
    let cut: string | undefined;
    try {
      res = await request(site.port, site.host, path, { ...sent, id });
    } catch (e) {
      if (!tolerateCut || !isCut(e)) throw e;
      cut = (e as NodeJS.ErrnoException).code;
    }
    // O Caddy pode responder (ex.: 413) ou ser cortado antes de a conexão com o upstream fechar, e um corte pode chegar
    // ao upstream DEPOIS da resposta: espera os registros desta requisição assentarem. Os de outras requisições têm
    // outro `id` e nunca sujam este teste.
    if (cut) await sleep(300);
    const mine = () => seen.filter((s) => s.id === id);
    for (let i = 0; i < 60 && mine().some((s) => !s.closed); i += 1) await sleep(50);
    return {
      status: res?.status ?? 0,
      body: res?.body ?? '',
      headers: res?.headers ?? {},
      firstByteMs: res?.firstByteMs ?? -1,
      /** Código do erro quando a borda derrubou a conexão sem responder (só com `tolerateCut`). */
      cut,
      upstreams: mine().map((s) => `${s.upstream}${s.path}`),
      /** Quantas requisições o upstream recebeu COMPLETAS (com o corpo inteiro). */
      completed: mine().filter((s) => s.completed).length,
    };
  };

  describe('site público (a internet)', () => {
    it.each([
      '/webhooks/shopify/orders-paid',
      '/webhooks/evolution/messages',
      '/voice/tools/get_state',
    ])('%s chega à Alfred', async (path) => {
      const res = await reach(PUBLIC, path, { method: 'POST', body: Buffer.from('{}') });
      expect(res.status).toBe(200);
      expect(res.upstreams).toEqual([`alfred${path}`]);
    });

    it.each([
      '/',
      '/api/overview',
      '/api/stream',
      '/auth/session',
      '/auth/login/options',
      '/login',
      '/settings',
      '/_next/static/chunks/app.js',
      '/webhooks/shopify', // sem a barra: não é o prefixo
      '/webhooks/outro/x',
      '/voice/tools', // idem
      '/voice/session',
      '/healthz',
      '/readyz',
    ])('%s é 404 e nunca chega à Alfred nem ao Jarvis', async (path) => {
      const res = await reach(PUBLIC, path);
      expect(res.status).toBe(404);
      expect(res.upstreams).toEqual([]);
    });

    it('não dá para entrar na API passando por um prefixo público com ".." ou %2e%2e', async () => {
      for (const path of [
        '/webhooks/shopify/../../api/overview',
        '/webhooks/shopify/%2e%2e/%2e%2e/api/overview',
        '/webhooks/shopify/..%2f..%2fapi/overview',
        '/voice/tools/../../auth/session',
      ]) {
        const res = await reach(PUBLIC, path);
        // Ou o Caddy recusa/normaliza o caminho, ou o que chega à Alfred ainda começa por um prefixo público: nunca /api ou /auth.
        for (const upstream of res.upstreams) {
          expect(upstream, path).toMatch(/^alfred\/(webhooks\/(shopify|evolution)|voice\/tools)\//);
          expect(upstream, path).not.toMatch(/\.\.|%2e|%2f/i);
        }
      }
    });

    it('corpo acima de 2 MB é cortado na borda (413): a Alfred nunca recebe a requisição inteira', async () => {
      const res = await reach(PUBLIC, '/webhooks/shopify/orders-paid', {
        method: 'POST',
        body: Buffer.alloc(3 * 1024 * 1024, 'a'),
        tolerateCut: true,
      });
      // O Caddy responde 413 e fecha a conexão enquanto o cliente ainda escreve: conforme a rede, quem manda recebe o 413
      // ou vê a conexão derrubada (ECONNRESET/EPIPE). Nos dois casos o corte foi na borda.
      expect(
        res.status === 413 || res.cut !== undefined,
        `status ${res.status}, corte ${res.cut}`,
      ).toBe(true);
      expect(res.completed).toBe(0);
    });

    it('um Host desconhecido não chega a nenhum upstream', async () => {
      const res = await reach({ host: 'outro.test', port: PUBLIC.port }, '/api/overview', {
        tolerateCut: true,
      });
      expect(res.upstreams).toEqual([]);
    });

    it('manda HSTS e não anuncia o servidor', async () => {
      const res = await reach(PUBLIC, '/nada');
      expect(res.headers['strict-transport-security']).toContain('max-age=31536000');
      expect(res.headers.server).toBeUndefined();
    });
  });

  describe('site interno (Tailscale)', () => {
    it.each(['/api/overview', '/api/stream-x', '/auth/session', '/auth/login/options'])(
      '%s vai à Alfred',
      async (path) => {
        const res = await reach(INTERNAL, path);
        expect(res.status).toBe(200);
        expect(res.upstreams).toEqual([`alfred${path}`]);
      },
    );

    it.each(['/', '/login', '/settings', '/_next/static/chunks/app.js'])(
      '%s vai ao Jarvis',
      async (path) => {
        const res = await reach(INTERNAL, path);
        expect(res.status).toBe(200);
        expect(res.upstreams).toEqual([`jarvis${path}`]);
      },
    );

    it('os webhooks NÃO são roteados à Alfred pelo site interno (ficam no site público, com a proteção deles)', async () => {
      const res = await reach(INTERNAL, '/webhooks/shopify/orders-paid');
      expect(res.upstreams).toEqual(['jarvis/webhooks/shopify/orders-paid']);
    });

    it('o SSE passa sem buffer: o primeiro evento chega antes do segundo ser enviado', async () => {
      const res = await reach(INTERNAL, '/api/stream');
      expect(res.status).toBe(200);
      expect(res.firstByteMs).toBeLessThan(1000);
      expect(res.body).toContain('primeiro');
      expect(res.body).toContain('segundo');
    });

    it('origem fora da faixa da Tailscale: 403 e nada chega aos upstreams', async () => {
      for (const path of ['/', '/api/overview', '/auth/session', '/settings']) {
        const res = await reach(DENIED, path);
        expect(res.status, path).toBe(403);
        expect(res.upstreams, path).toEqual([]);
      }
    });
  });
});
