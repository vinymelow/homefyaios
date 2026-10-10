/**
 * Ganchos de autenticação das rotas. A ordem é sempre: CSRF (global, antes de tudo) → sessão → confirmação forte.
 */
import { ForbiddenError, UnauthorizedError } from '@homefy/core';
import type { FastifyRequest } from 'fastify';
import { SESSION_COOKIE, type SessionContext, type SessionStore } from '../auth/sessions';

declare module 'fastify' {
  interface FastifyRequest {
    /** Sessão do operador, preenchida por `identify`/`requireSession`; `null` quando não há sessão viva. */
    auth: SessionContext | null;
  }
}

export interface AuthHooks {
  /** Lê o cookie e preenche `request.auth`, sem recusar ninguém. */
  identify(request: FastifyRequest): Promise<void>;
  /** 401 se não houver sessão viva. */
  requireSession(request: FastifyRequest): Promise<void>;
  /** 403 se a confirmação forte (passkey nos últimos 5 minutos) não estiver em vigor. */
  requireStrong(request: FastifyRequest): Promise<void>;
}

export function createAuthHooks(store: SessionStore): AuthHooks {
  const identify = async (request: FastifyRequest): Promise<void> => {
    const token = request.cookies[SESSION_COOKIE];
    request.auth = token ? await store.authenticate(token) : null;
  };
  const requireSession = async (request: FastifyRequest): Promise<void> => {
    await identify(request);
    if (!request.auth) {
      throw new UnauthorizedError(
        'auth.session_required',
        'Entre com a sua passkey para continuar.',
      );
    }
  };
  const requireStrong = async (request: FastifyRequest): Promise<void> => {
    if (!request.auth) await requireSession(request);
    if (!request.auth?.strongUntil) {
      throw new ForbiddenError(
        'auth.recent_passkey_required',
        'Confirme com a sua passkey (biometria) para continuar.',
      );
    }
  };
  return { identify, requireSession, requireStrong };
}
