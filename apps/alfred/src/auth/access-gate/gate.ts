/**
 * O portão Google do domínio do Jarvis (M13; ADR-056). Esta classe junta as peças (cookies, OIDC, lista de e-mails, Ledger) sem falar HTTP: as
 * rotas (`http/routes/access-gate.ts`) e o gancho por Host (`http/server.ts`) só chamam o que está aqui.
 *
 * Regras que moram aqui:
 *  - sem credencial do Google ou sem e-mail permitido, NADA entra (`availability()`; INV-011);
 *  - só o e-mail que o Google verificou E que está na lista passa; o hash dele vai no cookie, nunca o endereço;
 *  - o Ledger recebe `access.gate.allowed` ANTES de o cookie existir (se o Ledger falhar, ninguém entra; INV-009) e `access.gate.denied` a cada
 *    recusa do callback (nunca por requisição sem cookie, para um robô não encher o Ledger); sem e-mail em claro e sem token (INV-008);
 *  - a validade do cookie é o teto `access.gate_session_minutes` do dono, ou o padrão de configuração.
 */
import { randomUUID } from 'node:crypto';
import type { AccessGateDenialReason } from '@homefy/contracts/access';
import type { Pool } from '@homefy/db';
import type { JWTVerifyGetKey } from 'jose';
import type { AccessGateConfig } from '../../config';
import { emit } from '../../ledger/emit';
import type { Logger } from '../../lib/logger';
import { readLimit } from '../../lib/limits';
import { AccessAllowlist, maskEmail } from './allowlist';
import {
  FLOW_COOKIE,
  GATE_COOKIE,
  signFlowCookie,
  signGateCookie,
  verifyFlowCookie,
  verifyGateCookie,
  type GateCookieCheck,
} from './cookies';
import {
  GateDenied,
  authorizationUrl,
  exchangeCode,
  newNonce,
  newPkce,
  newState,
  remoteKeys,
  sameSecret,
  verifyIdToken,
} from './oidc';

export { FLOW_COOKIE, GATE_COOKIE };

/** Por que o portão está (ou não) aberto. */
export type GateAvailability = 'off' | 'no_credentials' | 'no_allowlist' | 'ready';

export interface AccessGateDeps {
  config: AccessGateConfig;
  pool: Pool;
  sessionSecret: string;
  logger: Logger;
  clock?: () => Date;
  fetch?: typeof fetch;
  /** Os testes injetam a deles (ou um relógio próprio); padrão: lê `access_allowed_emails` com cache de 30 s. */
  allowlist?: AccessAllowlist;
  /** O conjunto de chaves do provedor (os testes injetam um local). */
  keys?: JWTVerifyGetKey;
}

export type CallbackOutcome =
  { ok: true; gateCookie: string; expiresAt: Date } | { ok: false; reason: AccessGateDenialReason };

export interface BeginResult {
  redirectUrl: string;
  flowCookie: string;
}

export class AccessGate {
  readonly #d: AccessGateDeps;
  readonly allowlist: AccessAllowlist;
  readonly #now: () => Date;
  #keys: JWTVerifyGetKey | null;

  constructor(deps: AccessGateDeps) {
    this.#d = deps;
    this.#now = deps.clock ?? (() => new Date());
    this.allowlist =
      deps.allowlist ??
      new AccessAllowlist({
        db: deps.pool,
        secret: deps.sessionSecret,
        now: () => this.#now().getTime(),
      });
    this.#keys = deps.keys ?? null;
  }

  get config(): AccessGateConfig {
    return this.#d.config;
  }

  /** O nome do host do domínio (sem porta), ou `null` se o domínio não existe. */
  get host(): string | null {
    return this.#d.config.host;
  }

  async availability(): Promise<GateAvailability> {
    const { config } = this.#d;
    if (config.publicOrigin === null) return 'off';
    if (config.credentials === null || config.idp === null) return 'no_credentials';
    return (await this.allowlist.isEmpty()) ? 'no_allowlist' : 'ready';
  }

  /** Por quanto tempo vale o cookie: o teto do dono, ou o padrão da configuração. */
  async sessionMinutes(): Promise<{ minutes: number; source: 'owner' | 'default' }> {
    const owner = await readLimit(this.#d.pool, 'access.gate_session_minutes').catch(() => null);
    return owner === null
      ? { minutes: this.#d.config.sessionMinutesDefault, source: 'default' }
      : { minutes: owner, source: 'owner' };
  }

  /** O cookie do portão ainda vale? (Assinatura, validade e o e-mail ainda na lista.) */
  async checkCookie(token: string | undefined): Promise<GateCookieCheck> {
    const check = await verifyGateCookie(this.#d.sessionSecret, token, this.#now());
    if (!check.ok) return check;
    // Tirar o e-mail da lista derruba o cookie dele (em até 30 s).
    if (!(await this.allowlist.allowsHash(check.emailHash)))
      return { ok: false, reason: 'invalid' };
    return check;
  }

  /** Começa o login: sorteia `state`, `nonce` e o verificador do PKCE, e devolve o endereço do Google e o cookie do fluxo. */
  async begin(): Promise<BeginResult | null> {
    const { config } = this.#d;
    if (config.credentials === null || config.idp === null || config.redirectUri === null)
      return null;
    const state = newState();
    const nonce = newNonce();
    const pkce = newPkce();
    const flowCookie = await signFlowCookie(
      this.#d.sessionSecret,
      { state, nonce, verifier: pkce.verifier },
      this.#now(),
    );
    return {
      flowCookie,
      redirectUrl: authorizationUrl(config.idp, {
        clientId: config.credentials.clientId,
        redirectUri: config.redirectUri,
        state,
        nonce,
        challenge: pkce.challenge,
      }),
    };
  }

  /**
   * O retorno do Google. Qualquer falha vira uma recusa com motivo da lista fechada (e vai ao Ledger); só o e-mail verificado e permitido passa.
   * `query` é o que veio no endereço (nunca confiável): `error`, `code` e `state`.
   */
  async complete(input: {
    query: { error?: unknown; code?: unknown; state?: unknown };
    flowCookie: string | undefined;
  }): Promise<CallbackOutcome> {
    const { config } = this.#d;
    let email: string | null = null;
    try {
      if (config.credentials === null || config.idp === null || config.redirectUri === null) {
        throw new GateDenied('provider_error');
      }
      if (typeof input.query.error === 'string') throw new GateDenied('provider_error');
      const flow = await verifyFlowCookie(this.#d.sessionSecret, input.flowCookie, this.#now());
      if (!flow.ok) {
        throw new GateDenied(flow.reason === 'expired' ? 'state_expired' : 'state_invalid');
      }
      const { code, state } = input.query;
      if (
        typeof code !== 'string' ||
        typeof state !== 'string' ||
        code.length < 1 ||
        code.length > 2048 ||
        state.length > 256 ||
        !sameSecret(state, flow.flow.state)
      ) {
        throw new GateDenied('state_invalid');
      }
      const idToken = await exchangeCode(
        config.idp,
        {
          clientId: config.credentials.clientId,
          clientSecret: config.credentials.clientSecret,
          redirectUri: config.redirectUri,
          code,
          verifier: flow.flow.verifier,
        },
        this.#d.fetch === undefined ? {} : { fetch: this.#d.fetch },
      );
      this.#keys ??= remoteKeys(config.idp);
      const identity = await verifyIdToken(config.idp, this.#keys, idToken, {
        clientId: config.credentials.clientId,
        nonce: flow.flow.nonce,
        now: this.#now(),
      });
      email = identity.email;
      if (!identity.emailVerified) throw new GateDenied('email_not_verified');
      if (await this.allowlist.isEmpty()) throw new GateDenied('no_allowlist');
      if (!(await this.allowlist.allows(identity.email))) throw new GateDenied('email_not_allowed');

      const { minutes } = await this.sessionMinutes();
      const hash = this.allowlist.hash(identity.email);
      const masked = maskEmail(identity.email);
      // O Ledger primeiro: sem o evento gravado, o cookie não nasce (INV-009, INV-011).
      await emit(this.#d.pool, {
        type: 'access.gate.allowed',
        subject: { type: 'access_gate', id: 'google' },
        actor: 'operator',
        payload: {
          emailMasked: masked ?? '?***@invalido.local',
          emailHash: hash,
          sessionMinutes: minutes,
        },
        idempotencyKey: `access.gate.allowed:${randomUUID()}`,
      });
      const cookie = await signGateCookie(this.#d.sessionSecret, {
        emailHash: hash,
        now: this.#now(),
        minutes,
      });
      return { ok: true, gateCookie: cookie.token, expiresAt: cookie.expiresAt };
    } catch (error) {
      const reason: AccessGateDenialReason =
        error instanceof GateDenied ? error.reason : 'provider_error';
      if (!(error instanceof GateDenied)) {
        // Falha nossa (Ledger, banco): nega e registra só o tipo do erro, nunca o texto (pode trazer dado).
        this.#d.logger.error(
          { err: errorName(error) },
          'o portão Google falhou ao concluir o login',
        );
      }
      // Só vai ao Ledger a recusa de quem chegou a COMEÇAR o login (tem o cookie do fluxo) ou já tem e-mail conferido. Um pedido solto ao
      // callback, sem cookie, é ruído da internet: gravá-lo deixaria qualquer um encher o Ledger, que nunca se apaga (G-199; INV-009).
      if (email !== null || input.flowCookie !== undefined) await this.#recordDenied(reason, email);
      else
        this.#d.logger.info({ reason }, 'callback do portão Google sem fluxo: recusado sem Ledger');
      return { ok: false, reason };
    }
  }

  async #recordDenied(reason: AccessGateDenialReason, email: string | null): Promise<void> {
    try {
      await emit(this.#d.pool, {
        type: 'access.gate.denied',
        subject: { type: 'access_gate', id: 'google' },
        actor: 'system',
        payload: {
          reason,
          emailMasked: email === null ? null : maskEmail(email),
          emailHash: email === null ? null : this.allowlist.hash(email),
        },
        idempotencyKey: `access.gate.denied:${randomUUID()}`,
      });
    } catch (error) {
      this.#d.logger.error(
        { err: errorName(error) },
        'não deu para gravar a recusa do portão no Ledger',
      );
    }
  }
}

const errorName = (error: unknown): string => (error instanceof Error ? error.name : 'erro');
