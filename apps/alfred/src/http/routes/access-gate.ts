/**
 * Rotas `/auth/google/*` e o gancho por Host do portão Google (M13; ADR-056; IMPLEMENTATION.md §11.4). São as ÚNICAS rotas do host do domínio
 * que não exigem o cookie do portão, mais a conferência que a borda chama antes de rotear (`/check`):
 *
 *   GET  /auth/google/entrar    a tela "Entrar com Google" (HTML sem script); 503 se o login não está configurado
 *   GET  /auth/google/start     começa o fluxo (code + PKCE + state + nonce): cookie do fluxo e redirecionamento ao Google
 *   GET  /auth/google/callback  o retorno do Google; e-mail verificado e na lista → cookie do portão e `/`
 *   POST /auth/google/logout    apaga o cookie do portão
 *   GET  /auth/google/check     200 com cookie válido; senão 302 para a tela de entrada (navegação), 401, ou 503 (INV-011)
 *
 * O gancho `enforceGateOnHost` repete a conferência para QUALQUER rota que chegue com o Host do domínio, mesmo se a borda deixar passar (defesa
 * em profundidade). O Host de outra origem (a Tailscale, o `alfred-api` interno, os webhooks) não passa pelo portão.
 */
import type { FastifyInstance, FastifyReply, FastifyRequest } from 'fastify';
import { FLOW_COOKIE, FLOW_TTL_SECONDS, GATE_COOKIE } from '../../auth/access-gate/cookies';
import type { AccessGate } from '../../auth/access-gate/gate';
import {
  failedPage,
  GATE_PAGE_CSP,
  noAllowlistPage,
  noCredentialsPage,
  notAllowedPage,
  signInPage,
} from '../../auth/access-gate/pages';
import { PROBLEM_CONTENT_TYPE, problemFor } from '../problem';
import { limitBy, type RateLimiter } from '../rate-limit';

/** Os caminhos do host do domínio que NÃO exigem o cookie (o resto do portão). `/check` decide por conta própria. */
export const GATE_OPEN_PATHS: ReadonlySet<string> = new Set([
  '/auth/google/entrar',
  '/auth/google/start',
  '/auth/google/callback',
  '/auth/google/logout',
  '/auth/google/check',
]);

const pathOf = (request: FastifyRequest): string => request.url.split('?')[0] ?? '';

function sendHtml(reply: FastifyReply, status: number, html: string): FastifyReply {
  void reply.header('content-security-policy', GATE_PAGE_CSP);
  void reply.header('x-frame-options', 'DENY');
  return reply.code(status).type('text/html; charset=utf-8').send(html);
}

/** O pedido é uma navegação do navegador (quer HTML), e não uma chamada de API ou um fluxo de eventos. */
function wantsHtml(request: FastifyRequest): boolean {
  const method = String(request.headers['x-forwarded-method'] ?? request.method).toUpperCase();
  const accept = String(request.headers.accept ?? '');
  return method === 'GET' && accept.includes('text/html');
}

function clearCookie(reply: FastifyReply, name: string): void {
  void reply.clearCookie(name, { httpOnly: true, secure: true, sameSite: 'lax', path: '/' });
}

/** Responde "o portão está fechado" (503) no formato certo para quem pediu. */
function sendUnavailable(
  request: FastifyRequest,
  reply: FastifyReply,
  why: 'off' | 'no_credentials' | 'no_allowlist',
  asHtml: boolean = wantsHtml(request),
): FastifyReply {
  void reply.header('retry-after', '60');
  if (asHtml) {
    return sendHtml(reply, 503, why === 'no_allowlist' ? noAllowlistPage() : noCredentialsPage());
  }
  return reply
    .code(503)
    .type(PROBLEM_CONTENT_TYPE)
    .send(
      problemFor(503, 'access.gate_unavailable', 'Jarvis indisponível', {
        detail:
          why === 'no_allowlist'
            ? 'Defina o e-mail permitido em Ajustes, pela Tailscale.'
            : 'Configure o login Google em Conexões, pela Tailscale.',
        instance: request.id,
      }),
    );
}

/**
 * A conferência do portão para uma requisição. `true` = pode seguir. `false` = a resposta já foi enviada (503, 302 para a tela de entrada ou 401):
 * quem chama NÃO responde de novo.
 */
export async function enforceGate(
  gate: AccessGate,
  request: FastifyRequest,
  reply: FastifyReply,
): Promise<boolean> {
  const availability = await gate.availability();
  if (
    availability === 'off' ||
    availability === 'no_credentials' ||
    availability === 'no_allowlist'
  ) {
    sendUnavailable(request, reply, availability);
    return false;
  }
  const check = await gate.checkCookie(request.cookies[GATE_COOKIE]);
  if (check.ok) return true;
  void reply.header('cache-control', 'no-store');
  if (wantsHtml(request)) {
    void reply.redirect('/auth/google/entrar', 302);
    return false;
  }
  void reply
    .code(401)
    .type(PROBLEM_CONTENT_TYPE)
    .send(
      problemFor(401, 'access.gate_required', 'Entre com o Google', {
        detail: 'Entre com o Google em /auth/google/entrar.',
        instance: request.id,
      }),
    );
  return false;
}

/**
 * O gancho global: o que chega com o Host do domínio, e não é uma rota aberta do portão, exige o cookie. A decisão olha o Host que a borda
 * repassa (`X-Forwarded-Host` de um proxy de confiança, ou o `Host`), nunca o caminho.
 */
export function registerGateHostHook(app: FastifyInstance, gate: AccessGate): void {
  if (gate.host === null) return;
  const gateHost = gate.host.toLowerCase();
  app.addHook('onRequest', async (request, reply) => {
    if (request.hostname.toLowerCase() !== gateHost) return;
    if (GATE_OPEN_PATHS.has(pathOf(request))) return;
    if (!(await enforceGate(gate, request, reply))) return reply;
    return undefined;
  });
}

export interface AccessGateRouteDeps {
  gate: AccessGate;
  limiter: RateLimiter;
}

export function registerAccessGateRoutes(app: FastifyInstance, deps: AccessGateRouteDeps): void {
  const { gate } = deps;
  const limited = [limitBy(deps.limiter, 'gate')];

  app.register(
    (google, _options, done) => {
      google.get('/entrar', async (request, reply) => {
        const availability = await gate.availability();
        if (availability === 'ready') {
          const check = await gate.checkCookie(request.cookies[GATE_COOKIE]);
          if (check.ok) return reply.redirect('/', 302);
          return sendHtml(reply, 200, signInPage());
        }
        return sendUnavailable(request, reply, availability, true);
      });

      google.get('/start', { onRequest: limited }, async (request, reply) => {
        const availability = await gate.availability();
        if (availability !== 'ready') {
          return sendUnavailable(request, reply, availability, true);
        }
        const started = await gate.begin();
        if (started === null) return sendHtml(reply, 503, noCredentialsPage());
        void reply.setCookie(FLOW_COOKIE, started.flowCookie, {
          httpOnly: true,
          secure: true,
          sameSite: 'lax',
          path: '/',
          maxAge: FLOW_TTL_SECONDS,
        });
        void reply.header('cache-control', 'no-store');
        return reply.redirect(started.redirectUrl, 302);
      });

      google.get('/callback', { onRequest: limited }, async (request, reply) => {
        const availability = await gate.availability();
        if (availability === 'off' || availability === 'no_credentials') {
          return sendHtml(reply, 503, noCredentialsPage());
        }
        const outcome = await gate.complete({
          query: request.query as Record<string, unknown>,
          flowCookie: request.cookies[FLOW_COOKIE],
        });
        // O fluxo acabou, deu certo ou não: o cookie do fluxo não serve mais (o `state` é de uma vez só).
        clearCookie(reply, FLOW_COOKIE);
        void reply.header('cache-control', 'no-store');
        if (outcome.ok) {
          void reply.setCookie(GATE_COOKIE, outcome.gateCookie, {
            httpOnly: true,
            secure: true,
            sameSite: 'lax',
            path: '/',
            expires: outcome.expiresAt,
          });
          return reply.redirect('/', 302);
        }
        const emailReason =
          outcome.reason === 'email_not_allowed' ||
          outcome.reason === 'email_not_verified' ||
          outcome.reason === 'no_allowlist';
        return sendHtml(
          reply,
          emailReason ? 403 : 400,
          emailReason ? notAllowedPage() : failedPage(),
        );
      });

      google.post('/logout', { onRequest: limited }, async (_request, reply) => {
        clearCookie(reply, GATE_COOKIE);
        clearCookie(reply, FLOW_COOKIE);
        return reply.code(204).send();
      });

      // Chamada pela borda (`forward_auth`) antes de rotear. Sem limite de ritmo: é uma por arquivo do Jarvis, só HMAC e um conjunto em memória.
      google.get('/check', async (request, reply) => {
        if (!(await enforceGate(gate, request, reply))) return reply;
        void reply.header('cache-control', 'no-store');
        return reply.code(200).send();
      });

      done();
    },
    { prefix: '/auth/google' },
  );
}
