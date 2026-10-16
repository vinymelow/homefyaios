/** Fluxos de autenticação reutilizados pelos testes: cada função chama as rotas REAIS, como o Jarvis chamaria. */
import type { ChallengeResponse } from '@homefy/contracts';
import type { LightMyRequestResponse } from 'fastify';
import { issueBootstrapCode } from '../../src/auth/bootstrap';
import { SESSION_COOKIE } from '../../src/auth/sessions';
import { TEST_ORIGIN, type TestApp } from '../http/app';
import type { SoftwareAuthenticator, Tamper } from './authenticator';

/** Cabeçalhos que o Jarvis envia em toda requisição que muda estado. */
export const JARVIS_HEADERS = {
  origin: TEST_ORIGIN,
  'x-jarvis': '1',
  'content-type': 'application/json',
} as const;

export async function post(
  t: TestApp,
  url: string,
  body: unknown = {},
  opts: { cookie?: string | undefined; headers?: Record<string, string> } = {},
): Promise<LightMyRequestResponse> {
  return t.app.inject({
    method: 'POST',
    url,
    headers: {
      ...JARVIS_HEADERS,
      ...(opts.cookie ? { cookie: `${SESSION_COOKIE}=${opts.cookie}` } : {}),
      ...opts.headers,
    },
    payload: JSON.stringify(body),
  });
}

export async function get(
  t: TestApp,
  url: string,
  cookie?: string,
): Promise<LightMyRequestResponse> {
  return t.app.inject({
    method: 'GET',
    url,
    ...(cookie ? { headers: { cookie: `${SESSION_COOKIE}=${cookie}` } } : {}),
  });
}

/** O token do cookie `hfy_session` de uma resposta (ou `undefined` se a resposta não o definiu). */
export const sessionCookieOf = (res: LightMyRequestResponse): string | undefined =>
  res.cookies.find((c) => c.name === SESSION_COOKIE)?.value;

export const challengeOf = (
  res: LightMyRequestResponse,
): ChallengeResponse & { options: { challenge: string } } => res.json();

export async function newBootstrapCode(t: TestApp): Promise<string> {
  return (await issueBootstrapCode(t.pool, t.config.sessionSecret)).code;
}

export interface Registered {
  cookie: string;
  res: LightMyRequestResponse;
}

/** Primeiro registro: código de bootstrap → desafio → passkey. Devolve o cookie da sessão aberta. */
export async function registerFirstPasskey(
  t: TestApp,
  authenticator: SoftwareAuthenticator,
  options: { label?: string; code?: string; tamper?: Tamper } = {},
): Promise<Registered> {
  const code = options.code ?? (await newBootstrapCode(t));
  const opts = await post(t, '/auth/register/options', { bootstrapCode: code });
  if (opts.statusCode !== 200)
    throw new Error(`register/options falhou: ${opts.statusCode} ${opts.body}`);
  const { challengeId, options: creation } = challengeOf(opts);
  const res = await post(t, '/auth/register/verify', {
    challengeId,
    response: authenticator.createCredential(creation.challenge, options.tamper),
    ...(options.label ? { label: options.label } : {}),
  });
  const cookie = sessionCookieOf(res);
  if (res.statusCode !== 200 || !cookie)
    throw new Error(`register/verify falhou: ${res.statusCode} ${res.body}`);
  return { cookie, res };
}

export async function login(
  t: TestApp,
  authenticator: SoftwareAuthenticator,
  tamper?: Tamper,
): Promise<LightMyRequestResponse> {
  const opts = await post(t, '/auth/login/options');
  if (opts.statusCode !== 200) return opts;
  const { challengeId, options } = challengeOf(opts);
  return post(t, '/auth/login/verify', {
    challengeId,
    response: authenticator.getAssertion(options.challenge, tamper),
  });
}

export async function reauth(
  t: TestApp,
  cookie: string,
  authenticator: SoftwareAuthenticator,
  tamper?: Tamper,
): Promise<LightMyRequestResponse> {
  const opts = await post(t, '/auth/reauth/options', {}, { cookie });
  if (opts.statusCode !== 200) return opts;
  const { challengeId, options } = challengeOf(opts);
  return post(
    t,
    '/auth/reauth/verify',
    { challengeId, response: authenticator.getAssertion(options.challenge, tamper) },
    { cookie },
  );
}

let keyCounter = 0;
/** Chave de idempotência única, como o Jarvis gera uma por ação do usuário. */
export const newKey = (): string => `test-key-${Date.now().toString(36)}-${(keyCounter += 1)}`;

/** POST em /api/* como o Jarvis faz: sessão, CSRF e Idempotency-Key. */
export function apiPost(
  t: TestApp,
  url: string,
  body: unknown,
  opts: {
    cookie?: string | undefined;
    key?: string | undefined;
    headers?: Record<string, string>;
  } = {},
): Promise<LightMyRequestResponse> {
  return post(t, url, body, {
    cookie: opts.cookie,
    headers: { 'idempotency-key': opts.key ?? newKey(), ...opts.headers },
  });
}

/** PUT em /api/* como o Jarvis faz: sessão, CSRF e Idempotency-Key. */
export function apiPut(
  t: TestApp,
  url: string,
  body: unknown,
  opts: {
    cookie?: string | undefined;
    key?: string | undefined;
    headers?: Record<string, string>;
  } = {},
): Promise<LightMyRequestResponse> {
  return t.app.inject({
    method: 'PUT',
    url,
    headers: {
      ...JARVIS_HEADERS,
      ...(opts.cookie ? { cookie: `${SESSION_COOKIE}=${opts.cookie}` } : {}),
      'idempotency-key': opts.key ?? newKey(),
      ...opts.headers,
    },
    payload: JSON.stringify(body),
  });
}
