/**
 * Os dois cookies do portão Google (M13; ADR-056 pontos 2 e 3), ambos JWT HS256 assinados com chaves DERIVADAS do `SESSION_SECRET` (HKDF; uma por
 * uso, então um cookie de um nunca vale como o do outro) e ambos `__Host-` (só HTTPS, sem `Domain`, `Path=/`):
 *
 *  - `__Host-hfy_gate`: o portão passou. Só carrega o hash curto do e-mail e a validade. A passkey continua sendo a segunda camada (cookie próprio).
 *  - `__Host-hfy_oidc`: o fluxo em andamento (`state`, `nonce` e o verificador do PKCE), de 10 minutos, HttpOnly. Fica no navegador de quem começou o
 *    login, e é isso que amarra o `state` ao navegador (a defesa contra "login CSRF"). O código do Google é de uso único.
 */
import { hkdfSync } from 'node:crypto';
import { SignJWT, jwtVerify } from 'jose';

export const GATE_COOKIE = '__Host-hfy_gate';
export const FLOW_COOKIE = '__Host-hfy_oidc';
export const FLOW_TTL_SECONDS = 600;

const ISSUER = 'homefy-alfred';
const GATE_AUDIENCE = 'jarvis-gate';
const FLOW_AUDIENCE = 'jarvis-oidc';

type Purpose = 'gate' | 'flow';

/** A chave de cada uso: 32 bytes, derivados do segredo de sessão (nunca o segredo em si). */
function keyFor(secret: string, purpose: Purpose): Uint8Array {
  return new Uint8Array(
    hkdfSync('sha256', secret, 'homefy/access-gate/v1', `cookie/${purpose}`, 32),
  );
}

const seconds = (date: Date): number => Math.floor(date.getTime() / 1000);

export type GateCookieCheck =
  { ok: true; emailHash: string; expiresAt: Date } | { ok: false; reason: 'missing' | 'invalid' };

export async function signGateCookie(
  secret: string,
  input: { emailHash: string; now: Date; minutes: number },
): Promise<{ token: string; expiresAt: Date }> {
  const iat = seconds(input.now);
  const exp = iat + input.minutes * 60;
  const token = await new SignJWT({})
    .setProtectedHeader({ alg: 'HS256', typ: 'JWT' })
    .setIssuer(ISSUER)
    .setAudience(GATE_AUDIENCE)
    .setSubject(input.emailHash)
    .setIssuedAt(iat)
    .setExpirationTime(exp)
    .sign(keyFor(secret, 'gate'));
  return { token, expiresAt: new Date(exp * 1000) };
}

export async function verifyGateCookie(
  secret: string,
  token: string | undefined,
  now: Date,
): Promise<GateCookieCheck> {
  if (token === undefined || token === '') return { ok: false, reason: 'missing' };
  try {
    const { payload } = await jwtVerify(token, keyFor(secret, 'gate'), {
      algorithms: ['HS256'],
      issuer: ISSUER,
      audience: GATE_AUDIENCE,
      currentDate: now,
      requiredClaims: ['exp', 'iat', 'sub'],
    });
    const sub = payload.sub;
    if (typeof sub !== 'string' || !/^[0-9a-f]{16}$/.test(sub) || payload.exp === undefined) {
      return { ok: false, reason: 'invalid' };
    }
    return { ok: true, emailHash: sub, expiresAt: new Date(payload.exp * 1000) };
  } catch {
    return { ok: false, reason: 'invalid' };
  }
}

export interface OidcFlow {
  state: string;
  nonce: string;
  verifier: string;
}

export async function signFlowCookie(secret: string, flow: OidcFlow, now: Date): Promise<string> {
  const iat = seconds(now);
  return new SignJWT({ st: flow.state, nn: flow.nonce, cv: flow.verifier })
    .setProtectedHeader({ alg: 'HS256', typ: 'JWT' })
    .setIssuer(ISSUER)
    .setAudience(FLOW_AUDIENCE)
    .setIssuedAt(iat)
    .setExpirationTime(iat + FLOW_TTL_SECONDS)
    .sign(keyFor(secret, 'flow'));
}

export type FlowCheck =
  { ok: true; flow: OidcFlow } | { ok: false; reason: 'missing' | 'invalid' | 'expired' };

export async function verifyFlowCookie(
  secret: string,
  token: string | undefined,
  now: Date,
): Promise<FlowCheck> {
  if (token === undefined || token === '') return { ok: false, reason: 'missing' };
  try {
    const { payload } = await jwtVerify(token, keyFor(secret, 'flow'), {
      algorithms: ['HS256'],
      issuer: ISSUER,
      audience: FLOW_AUDIENCE,
      currentDate: now,
      requiredClaims: ['exp', 'iat'],
    });
    const { st, nn, cv } = payload as Record<string, unknown>;
    if (typeof st !== 'string' || typeof nn !== 'string' || typeof cv !== 'string') {
      return { ok: false, reason: 'invalid' };
    }
    return { ok: true, flow: { state: st, nonce: nn, verifier: cv } };
  } catch (error) {
    // `JWTExpired` é o único caso que merece a frase "venceu"; o resto é inválido.
    const code = (error as { code?: string }).code;
    return { ok: false, reason: code === 'ERR_JWT_EXPIRED' ? 'expired' : 'invalid' };
  }
}
