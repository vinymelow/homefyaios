/**
 * Contrato do login Google (INV-007, M13; ADR-056): o MESMO montador de endereço, a MESMA troca de código e o MESMO "testar conexão" que rodam em
 * produção, contra respostas GRAVADAS (`test/fixtures/google-login`, escritas a partir do formato publicado; não são captura do Google real). Os
 * endereços do Google são FIXADOS em `GOOGLE_OIDC`: se o documento de descoberta mudar, este teste e o "Testar conexão" acusam.
 * Puro: sem banco e sem rede.
 */
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { GOOGLE_OIDC, accessRedirectUri } from '@homefy/contracts/access';
import { createLocalJWKSet, importJWK, type JWK } from 'jose';
import { describe, expect, it } from 'vitest';
import {
  GateDenied,
  authorizationUrl,
  exchangeCode,
  newPkce,
} from '../../src/auth/access-gate/oidc';
import { checkGoogleLogin, type FetchLike } from '../../src/auth/access-gate/probe';
import type { GoogleIdpEndpoints } from '../../src/config';

const fixture = (name: string): unknown =>
  JSON.parse(readFileSync(join(import.meta.dirname, '../fixtures/google-login', name), 'utf8'));

const IDP: GoogleIdpEndpoints = {
  issuers: [GOOGLE_OIDC.issuer, GOOGLE_OIDC.issuerAlt],
  discovery: GOOGLE_OIDC.discovery,
  authorization: GOOGLE_OIDC.authorization,
  token: GOOGLE_OIDC.token,
  jwks: GOOGLE_OIDC.jwks,
  simulated: false,
};
const CREDS = {
  clientId: '1234567890-abcdefghij.apps.googleusercontent.com',
  clientSecret: ['GOCSPX', 'y'.repeat(28)].join('-'),
  redirectUri: accessRedirectUri('https://jarvis.homefyshop.online'),
};

const reply = (status: number, body: unknown): Response =>
  new Response(JSON.stringify(body), { status, headers: { 'content-type': 'application/json' } });

/** O Google gravado: descoberta, chaves e o endpoint de token (com a resposta de erro que o teste escolher). */
function recordedGoogle(options: { token?: Response; discovery?: unknown } = {}): {
  fetch: FetchLike;
  calls: { url: string; method: string; body: string }[];
} {
  const calls: { url: string; method: string; body: string }[] = [];
  return {
    calls,
    fetch: async (url, init) => {
      calls.push({ url, method: String(init.method), body: String(init.body ?? '') });
      if (url === GOOGLE_OIDC.discovery)
        return reply(200, options.discovery ?? fixture('discovery.json'));
      if (url === GOOGLE_OIDC.jwks) return reply(200, fixture('jwks.json'));
      if (url === GOOGLE_OIDC.token) {
        return options.token ?? reply(400, fixture('token-invalid-grant.json'));
      }
      return reply(404, {});
    },
  };
}

describe('os endereços fixados batem com o que o Google anuncia (descoberta gravada)', () => {
  const d = fixture('discovery.json') as Record<string, unknown>;

  it('issuer, autorização, token e chaves', () => {
    expect(d.issuer).toBe(GOOGLE_OIDC.issuer);
    expect(d.authorization_endpoint).toBe(GOOGLE_OIDC.authorization);
    expect(d.token_endpoint).toBe(GOOGLE_OIDC.token);
    expect(d.jwks_uri).toBe(GOOGLE_OIDC.jwks);
  });

  it('o Google assina em RS256, aceita PKCE S256 e os escopos que o portão pede (e só eles)', () => {
    expect(d.id_token_signing_alg_values_supported).toContain('RS256');
    expect(d.code_challenge_methods_supported).toContain('S256');
    for (const scope of GOOGLE_OIDC.scope.split(' ')) expect(d.scopes_supported).toContain(scope);
    expect(GOOGLE_OIDC.scope).toBe('openid email');
    expect(d.claims_supported).toEqual(
      expect.arrayContaining(['email', 'email_verified', 'iss', 'aud', 'exp']),
    );
  });

  it('todos os endereços são https, e o do redirecionamento é fixo a partir da origem pública', () => {
    for (const url of [
      GOOGLE_OIDC.authorization,
      GOOGLE_OIDC.token,
      GOOGLE_OIDC.jwks,
      GOOGLE_OIDC.discovery,
    ]) {
      expect(new URL(url).protocol).toBe('https:');
    }
    expect(accessRedirectUri('https://jarvis.homefyshop.online')).toBe(
      'https://jarvis.homefyshop.online/auth/google/callback',
    );
    expect(accessRedirectUri('https://jarvis.homefyshop.online/')).toBe(
      'https://jarvis.homefyshop.online/auth/google/callback',
    );
  });
});

describe('o formato das chaves e do endereço de autorização', () => {
  it('o JWKS gravado é lido pela biblioteca (cada chave é RSA com kid e alg)', async () => {
    const jwks = fixture('jwks.json') as { keys: JWK[] };
    expect(jwks.keys.length).toBeGreaterThanOrEqual(1);
    for (const key of jwks.keys) {
      expect(key).toMatchObject({ kty: 'RSA', alg: 'RS256', use: 'sig' });
      expect(typeof key.kid).toBe('string');
      await expect(importJWK(key, 'RS256')).resolves.toBeDefined();
    }
    expect(() => createLocalJWKSet(jwks)).not.toThrow();
  });

  it('o endereço de autorização leva exatamente os parâmetros do fluxo code + PKCE', () => {
    const pkce = newPkce();
    const url = new URL(
      authorizationUrl(IDP, {
        clientId: CREDS.clientId,
        redirectUri: CREDS.redirectUri,
        state: 'st',
        nonce: 'nn',
        challenge: pkce.challenge,
      }),
    );
    expect(`${url.origin}${url.pathname}`).toBe(GOOGLE_OIDC.authorization);
    expect([...url.searchParams.keys()].sort()).toEqual([
      'client_id',
      'code_challenge',
      'code_challenge_method',
      'nonce',
      'prompt',
      'redirect_uri',
      'response_type',
      'scope',
      'state',
    ]);
    // O PKCE: o desafio é o SHA-256 do verificador, em base64url, 43 caracteres.
    expect(pkce.verifier).toMatch(/^[A-Za-z0-9_-]{43}$/);
    expect(pkce.challenge).toMatch(/^[A-Za-z0-9_-]{43}$/);
    expect(pkce.challenge).not.toBe(pkce.verifier);
  });
});

describe('a troca do código pelo token', () => {
  const input = { ...CREDS, code: 'codigo-de-exemplo', verifier: newPkce().verifier };

  it('POST de formulário ao endpoint de token com o client secret só no corpo; devolve só o id_token', async () => {
    const seen: { url: string; init: RequestInit }[] = [];
    const token = await exchangeCode(IDP, input, {
      fetch: async (url, init) => {
        seen.push({ url: String(url), init: init as RequestInit });
        return reply(200, fixture('token-response.json'));
      },
    });
    expect(token).toContain('.');
    expect(seen).toHaveLength(1);
    expect(seen[0]?.url).toBe(GOOGLE_OIDC.token);
    expect(seen[0]?.init.method).toBe('POST');
    const form = new URLSearchParams(String(seen[0]?.init.body));
    expect(Object.fromEntries(form)).toEqual({
      grant_type: 'authorization_code',
      code: input.code,
      client_id: CREDS.clientId,
      client_secret: CREDS.clientSecret,
      redirect_uri: CREDS.redirectUri,
      code_verifier: input.verifier,
    });
    // O client secret não vai na URL nem em cabeçalho.
    expect(seen[0]?.url).not.toContain(CREDS.clientSecret);
    expect(JSON.stringify(seen[0]?.init.headers)).not.toContain(CREDS.clientSecret);
    // Nunca segue redirecionamento (o corpo com o segredo não pode ir a outro lugar).
    expect(seen[0]?.init.redirect).toBe('error');
  });

  it.each([
    ['erro do Google (400)', async () => reply(400, fixture('token-invalid-grant.json'))],
    ['sem id_token', async () => reply(200, { access_token: 'x' })],
    ['id_token que não é texto', async () => reply(200, { id_token: 12345 })],
    ['corpo que não é JSON', async () => new Response('<html>', { status: 200 })],
    [
      'falha de rede',
      async () => {
        throw new TypeError('fetch failed');
      },
    ],
  ])(
    '%s vira token_exchange_failed, sem repetir o que o Google disse',
    async (_nome, fetchLike) => {
      const error = await exchangeCode(IDP, input, { fetch: fetchLike }).catch((e: unknown) => e);
      expect(error).toBeInstanceOf(GateDenied);
      expect((error as GateDenied).reason).toBe('token_exchange_failed');
      expect((error as GateDenied).message).toBe('token_exchange_failed');
    },
  );
});

describe('"Testar conexão" do login Google', () => {
  it('descoberta e chaves conferem e o Google não recusa o cliente: ok, com a frase honesta sobre a prova final', async () => {
    const google = recordedGoogle();
    const result = await checkGoogleLogin({ idp: IDP, ...CREDS, fetch: google.fetch });
    expect(result.ok).toBe(true);
    expect(result.message).toContain('primeiro login');
    // Só leitura: duas buscas (GET) e UM POST ao token com um código falso.
    expect(google.calls.map((c) => `${c.method} ${c.url}`)).toEqual([
      `GET ${GOOGLE_OIDC.discovery}`,
      `GET ${GOOGLE_OIDC.jwks}`,
      `POST ${GOOGLE_OIDC.token}`,
    ]);
    expect(new URLSearchParams(google.calls[2]?.body).get('code')).toBe('homefy-connection-test');
    expect(result.message).not.toContain(CREDS.clientSecret);
  });

  it('invalid_client (ID ou chave errados) reprova, e só ele', async () => {
    const wrong = recordedGoogle({ token: reply(401, fixture('token-invalid-client.json')) });
    const result = await checkGoogleLogin({ idp: IDP, ...CREDS, fetch: wrong.fetch });
    expect(result).toEqual({
      ok: false,
      message: 'O Google recusou o ID do cliente ou a chave secreta.',
    });
    // Outra resposta de erro (inesperada) NÃO reprova o dono: a chave se prova de vez no primeiro login.
    const odd = recordedGoogle({ token: reply(400, { error: 'invalid_request' }) });
    expect((await checkGoogleLogin({ idp: IDP, ...CREDS, fetch: odd.fetch })).ok).toBe(true);
  });

  it('se o Google mudou um endereço do documento de descoberta, reprova e manda avisar o agente de código', async () => {
    const changed = {
      ...(fixture('discovery.json') as object),
      token_endpoint: 'https://novo.example/token',
    };
    const result = await checkGoogleLogin({
      idp: IDP,
      ...CREDS,
      fetch: recordedGoogle({ discovery: changed }).fetch,
    });
    expect(result.ok).toBe(false);
    expect(result.message).toContain('mudou os endereços');
  });

  it.each([
    [
      'descoberta fora do ar',
      async (url: string) => (url === GOOGLE_OIDC.discovery ? reply(503, {}) : undefined),
    ],
    [
      'descoberta ilegível',
      async (url: string) => (url === GOOGLE_OIDC.discovery ? reply(200, { oi: 1 }) : undefined),
    ],
    [
      'chaves vazias',
      async (url: string) => (url === GOOGLE_OIDC.jwks ? reply(200, { keys: [] }) : undefined),
    ],
  ])('%s reprova com uma frase nossa', async (_nome, override) => {
    const base = recordedGoogle();
    const result = await checkGoogleLogin({
      idp: IDP,
      ...CREDS,
      fetch: async (url, init) => (await override(url)) ?? base.fetch(url, init),
    });
    expect(result.ok).toBe(false);
    expect(result.message).not.toMatch(/\{|<|oi/);
  });

  it('sem rede, reprova pedindo para conferir a rede da VPS (e não vaza a mensagem do erro)', async () => {
    const result = await checkGoogleLogin({
      idp: IDP,
      ...CREDS,
      fetch: async () => {
        throw new TypeError(`fetch failed ${CREDS.clientSecret}`);
      },
    });
    expect(result.ok).toBe(false);
    expect(result.message).toContain('rede da VPS');
    expect(result.message).not.toContain(CREDS.clientSecret);
  });
});
