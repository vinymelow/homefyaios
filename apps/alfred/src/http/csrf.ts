/**
 * Proteção contra CSRF (IMPLEMENTATION.md §11.4, INV-016), em camadas:
 *  1. cookie `SameSite=Strict` (o navegador nem envia o cookie em requisição vinda de outro site);
 *  2. TODA rota que muda estado em `/api/*` e `/auth/*` confere que `Origin` é exatamente uma das origens do Jarvis (a lista fechada: a Tailscale e,
 *     se existir, o domínio; ADR-056);
 *  3. e exige o cabeçalho `X-Jarvis: 1`, que um formulário de outro site não consegue enviar sem pré-verificação.
 * Webhooks e ferramentas de voz ficam fora: têm proteção própria (HMAC, token) e não aceitam cookie.
 *
 * O que decide é a ROTA que o roteador casou (`routeOptions.url`), não o texto cru do endereço: o roteador decodifica o caminho antes de casar,
 * então `POST /%61pi/...` chega em `/api/...`, e uma conferência só pelo texto cru deixaria passar (G-199). O caminho decodificado também é
 * conferido, para a recusa valer mesmo quando nenhuma rota casa.
 */
import { ForbiddenError } from '@homefy/core';
import type { FastifyInstance } from 'fastify';

const SAFE_METHODS = new Set(['GET', 'HEAD', 'OPTIONS']);
const GUARDED_PREFIXES = ['/api/', '/auth/'];

/** O caminho como o roteador o vê. Um `%` malformado não decodifica: devolve o texto cru (o roteador o recusa de qualquer forma). */
function decoded(path: string): string {
  try {
    return decodeURI(path);
  } catch {
    return path;
  }
}

export function registerCsrfGuard(
  app: FastifyInstance,
  allowedOrigins: string | readonly string[],
): void {
  const allowed = new Set(typeof allowedOrigins === 'string' ? [allowedOrigins] : allowedOrigins);
  app.addHook('onRequest', async (request) => {
    if (SAFE_METHODS.has(request.method)) return;
    const raw = request.url.split('?')[0] ?? '';
    const candidates = [request.routeOptions?.url ?? '', raw, decoded(raw)];
    if (!candidates.some((path) => GUARDED_PREFIXES.some((prefix) => path.startsWith(prefix))))
      return;

    const origin = request.headers.origin;
    if (typeof origin !== 'string' || !allowed.has(origin)) {
      throw new ForbiddenError('auth.csrf_origin', 'Origem da requisição não permitida.');
    }
    if (request.headers['x-jarvis'] !== '1') {
      throw new ForbiddenError('auth.csrf_header', 'Cabeçalho X-Jarvis ausente.');
    }
  });
}
