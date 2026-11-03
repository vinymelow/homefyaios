/**
 * O fluxo OIDC do Google, "authorization code + PKCE" (M13; ADR-056 ponto 2). Este módulo só fala o protocolo: monta o endereço de autorização,
 * troca o código pelo `id_token` e VALIDA o `id_token`. Tudo que vem do Google é dado não confiável (INV-004): o `id_token` só vale depois de
 * assinatura pelo JWKS do Google, `iss`, `aud`, `exp` e `nonce`; o que o Google responde nunca vira texto de erro para ninguém.
 *
 * O client secret só existe aqui, no corpo do POST ao endpoint de token; nunca vai ao navegador, ao log nem ao Ledger (INV-008).
 */
import { createHash, randomBytes, timingSafeEqual } from 'node:crypto';
import type { AccessGateDenialReason } from '@homefy/contracts/access';
import { GOOGLE_OIDC } from '@homefy/contracts/access';
import { createRemoteJWKSet, jwtVerify, type JWTVerifyGetKey } from 'jose';
import { z } from 'zod';
import type { GoogleIdpEndpoints } from '../../config';

/** Uma recusa com o motivo da lista fechada; a mensagem nunca repete o que o Google disse. */
export class GateDenied extends Error {
  constructor(
    readonly reason: AccessGateDenialReason,
    options?: ErrorOptions,
  ) {
    super(reason, options);
    this.name = 'GateDenied';
  }
}

const b64u = (bytes: Uint8Array): string => Buffer.from(bytes).toString('base64url');

export interface Pkce {
  /** 43 a 128 caracteres (RFC 7636): 32 bytes aleatórios em base64url dão 43. */
  verifier: string;
  /** `BASE64URL(SHA256(verifier))`, método `S256`. */
  challenge: string;
}

export function newPkce(): Pkce {
  const verifier = b64u(randomBytes(32));
  return { verifier, challenge: b64u(createHash('sha256').update(verifier).digest()) };
}

export const newState = (): string => b64u(randomBytes(24));
export const newNonce = (): string => b64u(randomBytes(24));

/** Comparação em tempo constante de dois textos (o `state` do Google contra o do cookie). */
export function sameSecret(a: string, b: string): boolean {
  const left = Buffer.from(a);
  const right = Buffer.from(b);
  return left.length === right.length && timingSafeEqual(left, right);
}

export function authorizationUrl(
  idp: GoogleIdpEndpoints,
  input: { clientId: string; redirectUri: string; state: string; nonce: string; challenge: string },
): string {
  const url = new URL(idp.authorization);
  url.searchParams.set('response_type', 'code');
  url.searchParams.set('client_id', input.clientId);
  url.searchParams.set('redirect_uri', input.redirectUri);
  url.searchParams.set('scope', GOOGLE_OIDC.scope);
  url.searchParams.set('state', input.state);
  url.searchParams.set('nonce', input.nonce);
  url.searchParams.set('code_challenge', input.challenge);
  url.searchParams.set('code_challenge_method', 'S256');
  // Sem `access_type=offline`: o portão não quer refresh token nem acesso contínuo à conta. A tela de contas aparece mesmo com uma só conta aberta.
  url.searchParams.set('prompt', 'select_account');
  return url.toString();
}

const TokenResponse = z.object({ id_token: z.string().min(20).max(16_384) });

export interface ExchangeDeps {
  fetch?: typeof fetch;
  timeoutMs?: number;
}

/** Troca o código por tokens e devolve só o `id_token`. Qualquer falha vira `token_exchange_failed`, sem repetir a resposta. */
export async function exchangeCode(
  idp: GoogleIdpEndpoints,
  input: {
    clientId: string;
    clientSecret: string;
    redirectUri: string;
    code: string;
    verifier: string;
  },
  deps: ExchangeDeps = {},
): Promise<string> {
  const body = new URLSearchParams({
    grant_type: 'authorization_code',
    code: input.code,
    client_id: input.clientId,
    client_secret: input.clientSecret,
    redirect_uri: input.redirectUri,
    code_verifier: input.verifier,
  });
  try {
    const response = await (deps.fetch ?? fetch)(idp.token, {
      method: 'POST',
      headers: { 'content-type': 'application/x-www-form-urlencoded', accept: 'application/json' },
      body,
      redirect: 'error',
      signal: AbortSignal.timeout(deps.timeoutMs ?? 10_000),
    });
    if (!response.ok) throw new Error(`token endpoint ${response.status}`);
    return TokenResponse.parse(await response.json()).id_token;
  } catch (cause) {
    throw new GateDenied('token_exchange_failed', { cause });
  }
}

/** O conjunto de chaves do provedor, com cache e limite de tentativas (a biblioteca refaz a busca quando aparece uma chave nova). */
export function remoteKeys(idp: GoogleIdpEndpoints): JWTVerifyGetKey {
  return createRemoteJWKSet(new URL(idp.jwks), {
    timeoutDuration: 5_000,
    cooldownDuration: 30_000,
    cacheMaxAge: 10 * 60_000,
  });
}

export interface VerifiedIdentity {
  /** Em minúsculas e sem espaços. */
  email: string;
  emailVerified: boolean;
}

/**
 * Valida o `id_token`: assinatura (RS256, pelo JWKS), `iss`, `aud` (o client id), `exp` (e `iat`, com 60 s de tolerância de relógio) e `nonce`.
 * Devolve o e-mail e se o Google o verificou. A decisão de quem entra (e-mail verificado e na lista) é de quem chama.
 */
export async function verifyIdToken(
  idp: GoogleIdpEndpoints,
  keys: JWTVerifyGetKey,
  idToken: string,
  expected: { clientId: string; nonce: string; now: Date },
): Promise<VerifiedIdentity> {
  let payload: Record<string, unknown>;
  try {
    const result = await jwtVerify(idToken, keys, {
      algorithms: ['RS256'],
      issuer: [...idp.issuers],
      audience: expected.clientId,
      currentDate: expected.now,
      clockTolerance: 60,
      requiredClaims: ['exp', 'iat', 'sub'],
    });
    payload = result.payload as Record<string, unknown>;
  } catch (cause) {
    throw new GateDenied('token_invalid', { cause });
  }
  // O `nonce` amarra o token a ESTE pedido de login (anti-replay).
  if (typeof payload.nonce !== 'string' || !sameSecret(payload.nonce, expected.nonce)) {
    throw new GateDenied('nonce_mismatch');
  }
  const email = payload.email;
  if (typeof email !== 'string' || email.length > 254) throw new GateDenied('token_invalid');
  // O Google marca `email_verified` como booleano; versões antigas mandavam o texto "true". Qualquer outra coisa não vale.
  const verified = payload.email_verified === true || payload.email_verified === 'true';
  return { email: email.trim().toLowerCase(), emailVerified: verified };
}
