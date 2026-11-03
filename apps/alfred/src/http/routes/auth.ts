/**
 * Rotas `/auth/*` (IMPLEMENTATION.md §11.4, ADR-016). Fluxos:
 *
 *  - Primeiro registro: `alfred bootstrap` (no servidor) imprime um código de uso único, ou `alfred invite` / `install.sh` imprimem o LINK de
 *    convite (M11, T-1115; o segredo vai no fragmento e a página `/convite` o manda aqui como `bootstrapCode`). Com ele, `register/options`
 *    + `register/verify` criam a passkey e já abrem uma sessão com confirmação forte.
 *  - Convite para outro aparelho: `POST /auth/invites`, só numa sessão com confirmação forte (como "Adicionar este aparelho").
 *  - Novas passkeys (celular, notebook): só a partir de uma sessão aberta COM confirmação forte. É mais estrito que
 *    "sessão aberta": uma sessão roubada não consegue registrar a passkey do atacante, que valeria para sempre.
 *  - Entrar: `login/options` + `login/verify` (biometria do aparelho; sem senha, sem nome de usuário).
 *  - Confirmação forte: `reauth/options` + `reauth/verify` renovam por 5 minutos o direito às ações sensíveis.
 *
 * Toda rota sem sessão passa pelo limitador de ritmo. Falhas de login e de registro nunca dizem POR QUE falharam.
 */
import { InviteRequest } from '@homefy/contracts/access';
import { AccessInvite } from '@homefy/contracts/system';
import {
  AuthVerifyRequest,
  ChallengeResponse,
  LoginResponse,
  PasskeyListResponse,
  RegisterOptionsRequest,
  RegisterVerifyRequest,
  RegisterVerifyResponse,
  ReauthResponse,
  SessionListResponse,
  AuthSessionResponse,
  type PasskeyInfo,
  type SessionInfo,
} from '@homefy/contracts';
import {
  ConflictError,
  ForbiddenError,
  NotFoundError,
  UnauthorizedError,
  ValidationError,
  uuidv7,
} from '@homefy/core';
import { PG, parseDbError, withTransaction, type Pool } from '@homefy/db';
import type { FastifyInstance, FastifyReply, FastifyRequest } from 'fastify';
import { z } from 'zod';
import { consumeChallenge, createChallenge } from '../../auth/challenges';
import {
  claimBootstrapCode,
  findUsableBootstrapCode,
  inviteUrl,
  issueAccessCode,
} from '../../auth/bootstrap';
import { emit } from '../../ledger/emit';
import { GATE_COOKIE } from '../../auth/access-gate/cookies';
import {
  activePasskeys,
  authenticationOptions,
  passkeyBelongsTo,
  recordPasskeyUse,
  registrationOptions,
  verifyAuthentication,
  verifyRegistration,
  type PasskeyRow,
  type PasskeyScope,
  type WebAuthnDirectory,
  type WebAuthnSettings,
} from '../../auth/passkeys';
import {
  SESSION_ABSOLUTE_DAYS,
  SESSION_COOKIE,
  type SessionContext,
  type SessionStore,
} from '../../auth/sessions';
import type { AuthHooks } from '../auth-hooks';
import { limitBy, type RateLimiter } from '../rate-limit';

export interface AuthRouteDeps {
  pool: Pool;
  sessions: SessionStore;
  hooks: AuthHooks;
  /** A lista fechada de pares (origem, RP ID) em que a passkey vale (ADR-056). */
  webauthn: WebAuthnDirectory;
  /** O nome do host do domínio atrás do portão Google (ADR-056), ou `null`: o "sair" do Jarvis apaga também o cookie do portão nele. */
  gateHost?: string | null;
  sessionSecret: string;
  /** Validade do convite emitido pelos Ajustes, em minutos (`AUTH_INVITE_TTL_MINUTES`). */
  inviteTtlMinutes: number;
  /** Limitador das rotas sem sessão. */
  limiter: RateLimiter;
}

const OPERATOR_NAME = 'Operador';
const IdParam = z.object({ id: z.uuid() });

const iso = (d: Date): string => d.toISOString();

export function toSessionInfo(s: SessionContext, currentId: string | null): SessionInfo {
  return {
    id: s.id,
    createdAt: iso(s.createdAt),
    lastSeenAt: iso(s.lastSeenAt),
    expiresAt: iso(s.expiresAt),
    strongUntil: s.strongUntil ? iso(s.strongUntil) : null,
    userAgent: s.userAgent,
    current: s.id === currentId,
  };
}

const toPasskeyInfo = (p: PasskeyRow, primaryRpId: string): PasskeyInfo => ({
  id: p.id,
  rpId: p.rpId ?? primaryRpId,
  label: p.label,
  deviceType: p.deviceType,
  backedUp: p.backedUp,
  createdAt: iso(p.createdAt),
  lastUsedAt: p.lastUsedAt ? iso(p.lastUsedAt) : null,
});

function setSessionCookie(reply: FastifyReply, token: string): void {
  void reply.setCookie(SESSION_COOKIE, token, {
    httpOnly: true,
    secure: true,
    sameSite: 'strict',
    path: '/',
    maxAge: SESSION_ABSOLUTE_DAYS * 24 * 60 * 60,
  });
}

function clearSessionCookie(reply: FastifyReply): void {
  void reply.clearCookie(SESSION_COOKIE, {
    httpOnly: true,
    secure: true,
    sameSite: 'strict',
    path: '/',
  });
}

const userAgentOf = (request: FastifyRequest): string | undefined => {
  const ua = request.headers['user-agent'];
  return typeof ua === 'string' ? ua : undefined;
};

export function registerAuthRoutes(app: FastifyInstance, deps: AuthRouteDeps): void {
  const { pool, sessions, hooks, limiter } = deps;
  const directory = deps.webauthn;
  const anonymous = [limitBy(limiter, 'auth')];

  /**
   * O par (origem, RP ID) desta requisição: o `Origin` conferido contra a lista fechada (o CSRF já recusou o que não está nela) ou, nas leituras
   * que não levam `Origin`, o host. Nunca texto livre do cliente (ADR-056 ponto 6).
   */
  const webauthnOf = (request: FastifyRequest): WebAuthnSettings =>
    directory.resolve({ origin: request.headers.origin, host: request.hostname });
  const scopeOf = (settings: WebAuthnSettings): PasskeyScope => ({
    rpId: settings.rpId,
    primaryRpId: directory.primaryRpId,
  });

  app.register(
    (auth, _options, done) => {
      // --- Estado ------------------------------------------------------------------------------
      auth.get('/session', async (request) => {
        await hooks.identify(request);
        if (request.auth) {
          const { rows } = await pool.query<{ display_name: string }>(
            'SELECT display_name FROM operator WHERE id = 1',
          );
          return AuthSessionResponse.parse({
            authenticated: true,
            operator: { displayName: rows[0]?.display_name ?? OPERATOR_NAME },
            session: toSessionInfo(request.auth, request.auth.id),
          });
        }
        const here = (await activePasskeys(pool, scopeOf(webauthnOf(request)))).length;
        // Sem passkey NESTA origem (cada origem tem o seu RP ID), mas com passkey em outra: a tela manda pedir o convite em vez do código de bootstrap.
        const elsewhere = here === 0 && (await activePasskeys(pool)).length > 0;
        return AuthSessionResponse.parse({
          authenticated: false,
          bootstrapRequired: here === 0,
          ...(elsewhere ? { passkeysElsewhere: true } : {}),
        });
      });

      // --- Registro de passkey -----------------------------------------------------------------
      auth.post('/register/options', { onRequest: anonymous }, async (request) => {
        const body = RegisterOptionsRequest.parse(request.body ?? {});
        await hooks.identify(request);

        let owner: { sessionId: string } | { bootstrapCodeId: string };
        if (request.auth) {
          await hooks.requireStrong(request);
          owner = { sessionId: request.auth.id };
        } else {
          if (!body.bootstrapCode) {
            throw new UnauthorizedError(
              'auth.bootstrap_required',
              'Informe o código impresso por "alfred bootstrap" no servidor.',
            );
          }
          const code = await findUsableBootstrapCode(pool, deps.sessionSecret, body.bootstrapCode);
          if (!code)
            throw new UnauthorizedError(
              'auth.bootstrap_invalid',
              'Código inválido, vencido ou já usado.',
            );
          owner = { bootstrapCodeId: code.id };
        }

        const webauthn = webauthnOf(request);
        const options = await registrationOptions(
          webauthn,
          OPERATOR_NAME,
          await activePasskeys(pool, scopeOf(webauthn)),
        );
        const challengeId = await createChallenge(pool, {
          purpose: 'register',
          challenge: options.challenge,
          ...owner,
        });
        return ChallengeResponse.parse({ challengeId, options });
      });

      auth.post('/register/verify', { onRequest: anonymous }, async (request, reply) => {
        const body = RegisterVerifyRequest.parse(request.body);
        await hooks.identify(request);

        const challenge = await consumeChallenge(pool, body.challengeId, 'register');
        if (!challenge) {
          throw new ValidationError(
            'auth.challenge_invalid',
            'Desafio inválido ou vencido. Comece de novo.',
          );
        }
        const viaSession = challenge.sessionId !== null;
        if (viaSession) {
          if (request.auth?.id !== challenge.sessionId) {
            throw new ForbiddenError(
              'auth.challenge_mismatch',
              'Este desafio pertence a outra sessão.',
            );
          }
          await hooks.requireStrong(request);
        } else if (challenge.bootstrapCodeId === null) {
          throw new ValidationError(
            'auth.challenge_invalid',
            'Desafio inválido ou vencido. Comece de novo.',
          );
        }

        const webauthn = webauthnOf(request);
        const verified = await verifyRegistration(webauthn, body.response, challenge.challenge);

        const result = await withTransaction(pool, async (tx) => {
          if (!viaSession && !(await claimBootstrapCode(tx, challenge.bootstrapCodeId as string))) {
            throw new UnauthorizedError(
              'auth.bootstrap_invalid',
              'Código inválido, vencido ou já usado.',
            );
          }
          const kind = viaSession
            ? null
            : ((
                await tx.query<{ kind: 'bootstrap_code' | 'invite' }>(
                  'SELECT kind FROM bootstrap_codes WHERE id = $1',
                  [challenge.bootstrapCodeId],
                )
              ).rows[0]?.kind ?? 'bootstrap_code');
          await tx.query(
            'INSERT INTO operator (id, display_name) VALUES (1, $1) ON CONFLICT (id) DO NOTHING',
            [OPERATOR_NAME],
          );
          const passkeyId = uuidv7();
          try {
            await tx.query(
              `INSERT INTO passkeys (id, operator_id, credential_id, public_key, counter, transports, device_type, backed_up, label, rp_id)
               VALUES ($1, 1, $2, $3, $4, $5, $6, $7, $8, $9)`,
              [
                passkeyId,
                verified.credentialId,
                verified.publicKey,
                verified.counter,
                verified.transports,
                verified.deviceType,
                verified.backedUp,
                body.label ?? null,
                webauthn.rpId,
              ],
            );
          } catch (error) {
            if (parseDbError(error).sqlstate === PG.uniqueViolation) {
              throw new ConflictError('auth.passkey_exists', 'Esta passkey já está registrada.');
            }
            throw error;
          }
          const created = (await activePasskeys(tx)).find((p) => p.id === passkeyId) as PasskeyRow;
          // M11 (T-1115): todo aparelho novo fica no Ledger, com o caminho por onde entrou (nunca o segredo).
          await emit(tx, {
            type: 'auth.passkey_registered',
            subject: { type: 'passkey', id: passkeyId },
            actor: 'operator',
            payload: {
              passkeyId,
              via: kind ?? 'session',
              inviteId: viaSession ? null : (challenge.bootstrapCodeId as string),
              deviceType: verified.deviceType,
            },
          });
          const opened = viaSession
            ? null
            : await sessions.create(tx, {
                userAgent: userAgentOf(request),
                ip: request.ip,
                strong: true,
              });
          return { created, opened };
        });

        request.log.warn(
          { via: viaSession ? 'session' : 'bootstrap', passkeyId: result.created.id },
          'passkey registrada',
        );
        if (result.opened) setSessionCookie(reply, result.opened.token);
        return RegisterVerifyResponse.parse({
          passkey: toPasskeyInfo(result.created, directory.primaryRpId),
          session: result.opened
            ? toSessionInfo(result.opened.session, result.opened.session.id)
            : null,
        });
      });

      // --- Convite para outro aparelho (M11, T-1115) --------------------------------------------
      // Só com a confirmação forte: uma sessão roubada não consegue convidar o aparelho do atacante. O link volta UMA vez, para quem pediu.
      auth.post(
        '/invites',
        { onRequest: [hooks.requireSession, hooks.requireStrong] },
        async (request, reply) => {
          // Onde o convite vale: uma origem da lista fechada (a que o dono escolheu, ou a de quem pediu). A passkey nasce presa ao RP ID dela.
          const body = InviteRequest.parse(request.body ?? {});
          const target =
            body.origin === undefined
              ? webauthnOf(request)
              : directory.settingsForOrigin(new URL(body.origin).origin);
          if (target === null) {
            throw new ValidationError(
              'auth.invite_origin',
              'Este endereço não é um dos endereços do Jarvis.',
            );
          }
          const issued = await issueAccessCode(pool, deps.sessionSecret, {
            kind: 'invite',
            ttlMinutes: deps.inviteTtlMinutes,
            via: 'session',
          });
          request.log.warn(
            { inviteId: issued.id, rpId: target.rpId },
            'convite de acesso emitido pelo dono',
          );
          void reply.header('cache-control', 'no-store');
          return AccessInvite.parse({
            url: inviteUrl(target.origin, issued.secret),
            expiresAt: issued.expiresAt.toISOString(),
          });
        },
      );

      // --- Entrar ------------------------------------------------------------------------------
      auth.post('/login/options', { onRequest: anonymous }, async (request) => {
        const webauthn = webauthnOf(request);
        if ((await activePasskeys(pool, scopeOf(webauthn))).length === 0) {
          throw new ConflictError(
            'auth.bootstrap_required',
            (await activePasskeys(pool)).length > 0
              ? 'Ainda não há passkey neste endereço. Pela Tailscale: Configurações → Convidar outro aparelho → Onde usar.'
              : 'Ainda não há passkey. Rode "alfred bootstrap" no servidor para o primeiro registro.',
          );
        }
        const options = await authenticationOptions(webauthn);
        const challengeId = await createChallenge(pool, {
          purpose: 'login',
          challenge: options.challenge,
        });
        return ChallengeResponse.parse({ challengeId, options });
      });

      auth.post('/login/verify', { onRequest: anonymous }, async (request, reply) => {
        const body = AuthVerifyRequest.parse(request.body);
        const challenge = await consumeChallenge(pool, body.challengeId, 'login');
        if (!challenge)
          throw new UnauthorizedError('auth.login_failed', 'Não foi possível confirmar a passkey.');

        const verified = await verifyAuthentication(
          pool,
          webauthnOf(request),
          body.response,
          challenge.challenge,
          'auth.login_failed',
          directory.primaryRpId,
        );
        const opened = await withTransaction(pool, async (tx) => {
          await recordPasskeyUse(tx, verified.passkey, verified.newCounter, verified.backedUp);
          return sessions.create(tx, {
            userAgent: userAgentOf(request),
            ip: request.ip,
            strong: true,
          });
        });
        await sessions
          .purge()
          .catch((err: unknown) => request.log.warn({ err }, 'limpeza de sessões falhou'));

        request.log.info({ passkeyId: verified.passkey.id }, 'login por passkey');
        setSessionCookie(reply, opened.token);
        return LoginResponse.parse({ session: toSessionInfo(opened.session, opened.session.id) });
      });

      // --- Confirmação forte -------------------------------------------------------------------
      auth.post('/reauth/options', { onRequest: [hooks.requireSession] }, async (request) => {
        const session = request.auth as SessionContext;
        const webauthn = webauthnOf(request);
        const options = await authenticationOptions(
          webauthn,
          await activePasskeys(pool, scopeOf(webauthn)),
        );
        const challengeId = await createChallenge(pool, {
          purpose: 'reauth',
          challenge: options.challenge,
          sessionId: session.id,
        });
        return ChallengeResponse.parse({ challengeId, options });
      });

      auth.post('/reauth/verify', { onRequest: [hooks.requireSession] }, async (request) => {
        const session = request.auth as SessionContext;
        const body = AuthVerifyRequest.parse(request.body);
        const challenge = await consumeChallenge(pool, body.challengeId, 'reauth');
        if (!challenge || challenge.sessionId !== session.id) {
          throw new UnauthorizedError(
            'auth.reauth_failed',
            'Não foi possível confirmar a passkey.',
          );
        }
        const verified = await verifyAuthentication(
          pool,
          webauthnOf(request),
          body.response,
          challenge.challenge,
          'auth.reauth_failed',
          directory.primaryRpId,
        );
        const strongUntil = await withTransaction(pool, async (tx) => {
          await recordPasskeyUse(tx, verified.passkey, verified.newCounter, verified.backedUp);
          return sessions.markStrong(tx, session.id);
        });
        if (!strongUntil)
          throw new UnauthorizedError('auth.session_required', 'A sessão expirou. Entre de novo.');
        request.log.info({ passkeyId: verified.passkey.id }, 'confirmação forte');
        return ReauthResponse.parse({ strongUntil: iso(strongUntil) });
      });

      // --- Sessões -----------------------------------------------------------------------------
      auth.post('/logout', { onRequest: [hooks.requireSession] }, async (request, reply) => {
        await sessions.revoke((request.auth as SessionContext).id);
        clearSessionCookie(reply);
        // No domínio, "sair" encerra as duas camadas: a passkey e o login Google (ADR-056).
        if (deps.gateHost && request.hostname.toLowerCase() === deps.gateHost.toLowerCase()) {
          void reply.clearCookie(GATE_COOKIE, {
            httpOnly: true,
            secure: true,
            sameSite: 'lax',
            path: '/',
          });
        }
        return reply.code(204).send();
      });

      auth.get('/sessions', { onRequest: [hooks.requireSession] }, async (request) => {
        const current = (request.auth as SessionContext).id;
        const all = await sessions.list();
        return SessionListResponse.parse({ sessions: all.map((s) => toSessionInfo(s, current)) });
      });

      auth.post(
        '/sessions/:id/revoke',
        { onRequest: [hooks.requireSession] },
        async (request, reply) => {
          const { id } = IdParam.parse(request.params);
          if (!(await sessions.revoke(id)))
            throw new NotFoundError('auth.session_not_found', 'Sessão não encontrada.');
          request.log.warn({ revokedSessionId: id }, 'sessão revogada');
          if (id === (request.auth as SessionContext).id) clearSessionCookie(reply);
          return reply.code(204).send();
        },
      );

      // --- Passkeys ----------------------------------------------------------------------------
      auth.get('/passkeys', { onRequest: [hooks.requireSession] }, async () =>
        PasskeyListResponse.parse({
          passkeys: (await activePasskeys(pool)).map((p) =>
            toPasskeyInfo(p, directory.primaryRpId),
          ),
        }),
      );

      auth.post(
        '/passkeys/:id/revoke',
        { onRequest: [hooks.requireSession, hooks.requireStrong] },
        async (request, reply) => {
          const { id } = IdParam.parse(request.params);
          const outcome = await withTransaction(pool, async (tx) => {
            const active = await activePasskeys(tx);
            const target = active.find((p) => p.id === id);
            if (!target) return 'missing' as const;
            if (active.length === 1) return 'last' as const; // nunca se tranca para fora do próprio sistema
            // A reserva (a Tailscale) nunca fica sem passkey: o domínio depende dela para gerar convites (ADR-056 ponto 7).
            const primary = { rpId: directory.primaryRpId, primaryRpId: directory.primaryRpId };
            if (
              passkeyBelongsTo(target, primary) &&
              active.filter((p) => passkeyBelongsTo(p, primary)).length === 1
            ) {
              return 'last' as const;
            }
            await tx.query('UPDATE passkeys SET revoked_at = now() WHERE id = $1', [id]);
            return 'revoked' as const;
          });
          if (outcome === 'missing')
            throw new NotFoundError('auth.passkey_not_found', 'Passkey não encontrada.');
          if (outcome === 'last') {
            throw new ConflictError(
              'auth.last_passkey',
              'Esta é a única passkey ativa; registre outra antes de revogá-la.',
            );
          }
          request.log.warn({ passkeyId: id }, 'passkey revogada');
          return reply.code(204).send();
        },
      );

      done();
    },
    { prefix: '/auth' },
  );
}
