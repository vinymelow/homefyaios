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
  /** O host que o upstream enxerga: o `X-Forwarded-Host` que o Caddy manda (o que a defesa por Host da Alfred usa) ou, sem ele, o `Host`. */
  host: string;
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
      host: String(req.headers['x-forwarded-host'] ?? req.headers.host ?? ''),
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

    // A conferência do portão Google (ADR-056): o `forward_auth` do Caddy a chama antes de rotear. O cookie de teste diz o que a Alfred responderia.
    if (upstream === 'alfred' && req.url === '/auth/google/check') {
      const cookie = String(req.headers.cookie ?? '');
      const accept = String(req.headers.accept ?? '');
      req.on('end', () => {
        if (cookie.includes('gate=ok')) {
          res.writeHead(200, { 'content-type': 'text/plain' });
          res.end('');
        } else if (cookie.includes('gate=off')) {
          res.writeHead(503, { 'content-type': 'text/plain' });
          res.end('portao-indisponivel');
        } else if (accept.includes('text/html')) {
          res.writeHead(302, { location: '/auth/google/entrar' });
          res.end('');
        } else {
          res.writeHead(401, { 'content-type': 'application/problem+json' });
          res.end('{"code":"access.gate_required"}');
        }
      });
      req.resume();
      return;
    }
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
  options: { method?: string; body?: Buffer; id?: string; headers?: Record<string, string> } = {},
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
          ...(options.headers ?? {}),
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
  const GATED = { host: 'jarvis-dominio.test', port: 18483 }; // o Jarvis no domínio, atrás do portão Google (ADR-056)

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
        `http://${INTERNAL.host}:${INTERNAL.port} {\n\timport internal_site\n}\n` +
        `http://${GATED.host}:${GATED.port} {\n\timport jarvis_gate_site\n}\n`,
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
      /** O host que cada upstream enxergou (na ordem). */
      hosts: mine().map((s) => s.host),
      /** Os caminhos das requisições COMPLETAS que chegaram ao upstream (a conferência do portão, que não tem corpo, completa sempre). */
      completedPaths: mine()
        .filter((s) => s.completed)
        .map((s) => s.path),
    };
  };

  describe('site público (a internet)', () => {
    it.each([
      '/webhooks/shopify/orders-paid',
      '/webhooks/evolution/messages',
      '/webhooks/meta',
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
      '/webhooks/meta/x', // ADR-073: só o caminho exato
      '/webhooks/metax',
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

  describe('site interno: a Tailscale NÃO passa pelo portão Google (é a reserva, ADR-056)', () => {
    it('chega à Alfred e ao Jarvis sem cookie nenhum e sem a conferência do portão', async () => {
      for (const path of ['/api/overview', '/auth/session', '/', '/login']) {
        const res = await reach(INTERNAL, path);
        expect(res.status, path).toBe(200);
        expect(
          res.upstreams.some((u) => u.includes('/auth/google/check')),
          path,
        ).toBe(false);
      }
    });
  });

  describe('site do domínio (o Jarvis atrás do login Google, ADR-056)', () => {
    /** O que chegou aos upstreams, SEM a conferência do portão (a Alfred a recebe de qualquer jeito: é ela que decide). */
    const beyondGate = (res: { upstreams: string[] }): string[] =>
      res.upstreams.filter((u) => u !== 'alfred/auth/google/check');
    const HTML = { accept: 'text/html,application/xhtml+xml' };
    const JSON_ACCEPT = { accept: 'application/json' };
    const OK = { cookie: 'gate=ok' };

    it.each([
      '/',
      '/login',
      '/settings',
      '/convite',
      '/_next/static/chunks/app.js',
      '/api/overview',
      '/api/stream',
      '/auth/session',
      '/auth/login/options',
      '/auth/google/check',
      '/webhooks/shopify/orders-paid',
      '/healthz',
    ])(
      'sem o cookie, %s nunca chega à Alfred nem ao Jarvis (navegação: 302 para a entrada)',
      async (path) => {
        const res = await reach(GATED, path, { headers: HTML });
        expect(res.status).toBe(302);
        expect(res.headers.location).toBe('/auth/google/entrar');
        expect(beyondGate(res)).toEqual([]);
      },
    );

    it.each(['/api/overview', '/api/stream', '/auth/session', '/_next/static/chunks/app.js', '/'])(
      'sem o cookie, fora de navegação (%s): 401 e nada passa',
      async (path) => {
        const res = await reach(GATED, path, { headers: JSON_ACCEPT });
        expect(res.status).toBe(401);
        expect(res.body).toContain('access.gate_required');
        expect(beyondGate(res)).toEqual([]);
      },
    );

    it('POST sem o cookie também é barrado (a Alfred nem recebe o corpo)', async () => {
      const res = await reach(GATED, '/api/products', {
        method: 'POST',
        body: Buffer.from('{}'),
        headers: JSON_ACCEPT,
      });
      expect(res.status).toBe(401);
      expect(beyondGate(res)).toEqual([]);
    });

    it.each(['/auth/google/entrar', '/auth/google/start', '/auth/google/callback?code=x&state=y'])(
      '%s é aberta: vai à Alfred sem cookie e sem a conferência',
      async (path) => {
        const res = await reach(GATED, path);
        expect(res.status).toBe(200);
        expect(res.upstreams).toEqual([`alfred${path}`]);
      },
    );

    // O app instalado (ADR-065): o iPhone e o Chrome buscam o ícone e o manifesto SEM cookie. Quatro arquivos, por caminho exato, só ao Jarvis.
    it.each([
      '/manifest.webmanifest',
      '/icons/icon-192.png',
      '/icons/icon-512.png',
      '/icons/apple-touch-icon.png',
    ])(
      '%s é aberto ao app instalado: vai ao Jarvis sem cookie e sem a conferência',
      async (path) => {
        const res = await reach(GATED, path);
        expect(res.status).toBe(200);
        expect(res.upstreams).toEqual([`jarvis${path}`]);
      },
    );

    it.each(['/sw.js', '/offline.html', '/offline.css', '/icons/icon-192.png/x', '/icons/'])(
      'o resto do app instalado (%s) continua atrás do portão',
      async (path) => {
        const res = await reach(GATED, path, { headers: HTML });
        expect(res.status).toBe(302);
        expect(res.headers.location).toBe('/auth/google/entrar');
        expect(beyondGate(res)).toEqual([]);
      },
    );

    it('a exceção do app instalado só vale para GET e HEAD, e não abre caminho para a API nem com ".."', async () => {
      const post = await reach(GATED, '/manifest.webmanifest', {
        method: 'POST',
        body: Buffer.from('{}'),
        headers: JSON_ACCEPT,
      });
      expect(post.status).toBe(401);
      expect(beyondGate(post)).toEqual([]);
      for (const path of [
        '/manifest.webmanifest/../api/overview',
        '/icons/icon-192.png/../../api/overview',
        '/icons/icon-192.png/%2e%2e/%2e%2e/api/overview',
        '/icons/../api/overview',
      ]) {
        const res = await reach(GATED, path, { headers: JSON_ACCEPT });
        expect(res.status, path).toBe(401);
        expect(beyondGate(res), path).toEqual([]);
      }
    });

    it('o sair (POST) também é aberto', async () => {
      const res = await reach(GATED, '/auth/google/logout', {
        method: 'POST',
        body: Buffer.from('{}'),
      });
      expect(res.status).toBe(200);
      expect(res.upstreams).toEqual(['alfred/auth/google/logout']);
    });

    it('com o cookie válido: a API vai à Alfred e o resto ao Jarvis, como no site interno', async () => {
      for (const path of ['/api/overview', '/auth/session', '/auth/login/options']) {
        const res = await reach(GATED, path, { headers: OK });
        expect(res.status, path).toBe(200);
        expect(beyondGate(res), path).toEqual([`alfred${path}`]);
      }
      for (const path of ['/', '/login', '/settings', '/_next/static/chunks/app.js']) {
        const res = await reach(GATED, path, { headers: OK });
        expect(res.status, path).toBe(200);
        expect(beyondGate(res), path).toEqual([`jarvis${path}`]);
      }
    });

    it('os webhooks NÃO são roteados à Alfred por este site (ficam no site público, com a proteção deles)', async () => {
      const res = await reach(GATED, '/webhooks/shopify/orders-paid', { headers: OK });
      expect(beyondGate(res)).toEqual(['jarvis/webhooks/shopify/orders-paid']);
    });

    it('a Alfred enxerga o Host do domínio (é por ele que a defesa em profundidade reconhece o site), na conferência e na rota', async () => {
      const res = await reach(GATED, '/api/overview', { headers: OK });
      expect(res.hosts.length).toBe(2); // a conferência do portão e a rota
      // O Caddy repassa o nome do host, sem a porta.
      for (const host of res.hosts) expect(host).toBe(GATED.host);
    });

    it('o SSE passa pelo portão sem buffer', async () => {
      const res = await reach(GATED, '/api/stream', { headers: OK });
      expect(res.status).toBe(200);
      expect(res.firstByteMs).toBeLessThan(1000);
      expect(res.body).toContain('primeiro');
      expect(res.body).toContain('segundo');
    });

    it('portão fechado (sem credencial ou sem e-mail): o 503 da Alfred chega ao navegador e nada passa', async () => {
      for (const path of ['/', '/api/overview', '/login']) {
        const res = await reach(GATED, path, { headers: { ...HTML, cookie: 'gate=off' } });
        expect(res.status, path).toBe(503);
        expect(res.body).toContain('portao-indisponivel');
        expect(beyondGate(res), path).toEqual([]);
      }
    });

    it('nem ".." nem %2e%2e a partir de uma rota aberta chegam à API sem o cookie', async () => {
      for (const path of [
        '/auth/google/start/../../api/overview',
        '/auth/google/entrar/%2e%2e/%2e%2e/api/overview',
        '/auth/google/callback/..%2f..%2fapi/overview',
        '/auth/google/../api/overview',
        '/AUTH/GOOGLE/START/../../API/OVERVIEW',
      ]) {
        const res = await reach(GATED, path, { headers: JSON_ACCEPT });
        // Ou o Caddy barra (401 do portão), ou só uma rota ABERTA do portão chegou à Alfred: nunca /api, nunca o Jarvis.
        for (const upstream of beyondGate(res)) {
          expect(upstream, path).toMatch(/^alfred\/auth\/google\/(entrar|start|callback|logout)/i);
          expect(upstream, path).not.toMatch(/\.\.|%2e|%2f|\/api\b/i);
        }
        expect(
          beyondGate(res).some((u) => u.startsWith('jarvis')),
          path,
        ).toBe(false);
      }
    });

    it('um Host desconhecido não chega a nenhum upstream', async () => {
      const res = await reach({ host: 'outro.test', port: GATED.port }, '/api/overview', {
        tolerateCut: true,
        headers: OK,
      });
      expect(res.upstreams).toEqual([]);
    });

    it('corpo acima de 2 MB é cortado na borda, mesmo com o cookie', async () => {
      const res = await reach(GATED, '/api/products', {
        method: 'POST',
        body: Buffer.alloc(3 * 1024 * 1024, 'a'),
        headers: OK,
        tolerateCut: true,
      });
      expect(
        res.status === 413 || res.cut !== undefined,
        `status ${res.status}, corte ${res.cut}`,
      ).toBe(true);
      expect(res.completedPaths.filter((p) => p !== '/auth/google/check')).toEqual([]);
    });

    // O envio de anexo (ADR-067) é a ÚNICA rota com teto maior: 70 MiB. Nenhuma outra ganha folga, e o anexo também tem teto.
    it('o envio de anexo aceita corpo acima de 2 MB (com o cookie) e chega à Alfred inteiro', async () => {
      const res = await reach(GATED, '/api/attachments', {
        method: 'POST',
        body: Buffer.alloc(3 * 1024 * 1024, 'a'),
        headers: { ...OK, 'content-type': 'image/png' },
      });
      expect(res.status).toBe(200);
      expect(res.upstreams).toContain('alfred/api/attachments');
    });

    it('o envio de anexo continua atrás do portão (sem o cookie, nada chega à Alfred)', async () => {
      const res = await reach(GATED, '/api/attachments', {
        method: 'POST',
        body: Buffer.from('x'),
        headers: { ...JSON_ACCEPT, 'content-type': 'image/png' },
      });
      expect(res.status).toBe(401);
      expect(beyondGate(res)).toEqual([]);
    });

    it('acima de 70 MiB o envio de anexo também é cortado na borda', async () => {
      const res = await reach(GATED, '/api/attachments', {
        method: 'POST',
        body: Buffer.alloc(71 * 1024 * 1024, 'a'),
        headers: { ...OK, 'content-type': 'video/mp4' },
        tolerateCut: true,
      });
      expect(
        res.status === 413 || res.cut !== undefined,
        `status ${res.status}, corte ${res.cut}`,
      ).toBe(true);
      expect(res.completedPaths.filter((p) => p !== '/auth/google/check')).toEqual([]);
    });

    it('as outras rotas da API continuam em 2 MB, mesmo ao lado do envio de anexo', async () => {
      for (const path of [
        '/api/attachments/x/content',
        '/api/attachments/',
        '/api/voice/session',
      ]) {
        const res = await reach(GATED, path, {
          method: 'POST',
          body: Buffer.alloc(3 * 1024 * 1024, 'a'),
          headers: OK,
          tolerateCut: true,
        });
        expect(res.status === 413 || res.cut !== undefined, `${path}: status ${res.status}`).toBe(
          true,
        );
      }
    });

    it('cabeçalhos de segurança: HSTS, sem MIME adivinhado, sem quadro, sem Referer, sem anunciar o servidor', async () => {
      const res = await reach(GATED, '/auth/google/entrar');
      expect(res.headers['strict-transport-security']).toContain('max-age=31536000');
      expect(res.headers['x-content-type-options']).toBe('nosniff');
      expect(res.headers['x-frame-options']).toBe('DENY');
      expect(res.headers['referrer-policy']).toBe('no-referrer');
      expect(res.headers.server).toBeUndefined();
      // Também na resposta barrada (o 302/401 do portão).
      const denied = await reach(GATED, '/api/overview', { headers: JSON_ACCEPT });
      expect(denied.headers['x-content-type-options']).toBe('nosniff');
      expect(denied.headers['strict-transport-security']).toContain('max-age=31536000');
    });
  });
});
