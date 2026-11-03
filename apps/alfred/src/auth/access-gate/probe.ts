/**
 * O "testar conexão" da ficha "Login Google" (M13; ADR-056 ponto 5): chamadas SÓ de leitura ao Google, sem login e sem efeito.
 *
 *  1. o documento de descoberta (`accounts.google.com/.well-known/openid-configuration`): os endereços que o Alfred usa (FIXADOS, INV-007) ainda são
 *     os que o Google anuncia? Se mudaram, o teste acusa em vez de o login seguir para um endereço novo;
 *  2. o conjunto de chaves públicas (`jwks_uri`): há chaves RSA para conferir a assinatura do `id_token`?
 *  3. o client id e o client secret: o endpoint de token recebe um código FALSO. O Google responde `invalid_client` quando o ID ou a chave estão
 *     errados e `invalid_grant` quando eles estão certos e só o código é ruim. Só `invalid_client` reprova; qualquer outra resposta não prova nada
 *     contra o dono (a chave só se prova de vez no primeiro login).
 *
 * O que o Google responde é dado não confiável (INV-004): só a forma é conferida e a frase para o dono é nossa. O client secret só vai no corpo do
 * POST ao endpoint de token, nunca à resposta, ao log ou ao Ledger (INV-008).
 */
import { z } from 'zod';
import type { GoogleIdpEndpoints } from '../../config';
import { newPkce } from './oidc';

export type FetchLike = (url: string, init: RequestInit) => Promise<Response>;

const Discovery = z.object({
  issuer: z.string().min(1),
  authorization_endpoint: z.string().min(1),
  token_endpoint: z.string().min(1),
  jwks_uri: z.string().min(1),
});
const Jwks = z.object({
  keys: z
    .array(z.object({ kty: z.string(), kid: z.string().optional(), alg: z.string().optional() }))
    .min(1),
});
const TokenError = z.object({ error: z.string() });

export async function checkGoogleLogin(options: {
  idp: GoogleIdpEndpoints;
  clientId: string;
  clientSecret: string;
  redirectUri: string;
  fetch?: FetchLike;
  timeoutMs?: number;
}): Promise<{ ok: boolean; message: string }> {
  const call: FetchLike = options.fetch ?? ((url, init) => fetch(url, init));
  const timeout = options.timeoutMs ?? 10_000;
  const get = (url: string): Promise<Response> =>
    call(url, {
      method: 'GET',
      headers: { accept: 'application/json' },
      signal: AbortSignal.timeout(timeout),
      redirect: 'error',
    });
  const { idp } = options;
  try {
    // 1. A descoberta.
    const discoveryRes = await get(idp.discovery);
    if (!discoveryRes.ok)
      return { ok: false, message: `O Google respondeu ${discoveryRes.status} à descoberta.` };
    const discovery = Discovery.safeParse(await discoveryRes.json().catch(() => null));
    if (!discovery.success)
      return { ok: false, message: 'O Google respondeu de um jeito inesperado.' };
    const d = discovery.data;
    if (
      !idp.issuers.includes(d.issuer) ||
      d.authorization_endpoint !== idp.authorization ||
      d.token_endpoint !== idp.token ||
      d.jwks_uri !== idp.jwks
    ) {
      return {
        ok: false,
        message:
          'O Google mudou os endereços do login: o Alfred usa os fixados. Avise o agente de código.',
      };
    }
    // 2. As chaves públicas.
    const jwksRes = await get(idp.jwks);
    if (!jwksRes.ok)
      return { ok: false, message: `O Google respondeu ${jwksRes.status} às chaves públicas.` };
    const jwks = Jwks.safeParse(await jwksRes.json().catch(() => null));
    if (!jwks.success || !jwks.data.keys.some((k) => k.kty === 'RSA')) {
      return { ok: false, message: 'As chaves públicas do Google vieram de um jeito inesperado.' };
    }
    // 3. O ID e a chave do cliente, com um código falso.
    const tokenRes = await call(idp.token, {
      method: 'POST',
      headers: { 'content-type': 'application/x-www-form-urlencoded', accept: 'application/json' },
      body: new URLSearchParams({
        grant_type: 'authorization_code',
        code: 'homefy-connection-test',
        client_id: options.clientId,
        client_secret: options.clientSecret,
        redirect_uri: options.redirectUri,
        code_verifier: newPkce().verifier,
      }),
      signal: AbortSignal.timeout(timeout),
      redirect: 'error',
    });
    const error = TokenError.safeParse(await tokenRes.json().catch(() => null));
    if (error.success && error.data.error === 'invalid_client') {
      return { ok: false, message: 'O Google recusou o ID do cliente ou a chave secreta.' };
    }
  } catch {
    return {
      ok: false,
      message: 'Não deu para falar com o Google. Confira a rede da VPS e tente de novo.',
    };
  }
  return {
    ok: true,
    message:
      'O Google respondeu: endereços e chaves públicas conferem e o ID e a chave do cliente não foram recusados. A prova final é o primeiro login.',
  };
}
