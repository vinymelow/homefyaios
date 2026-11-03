/**
 * O Google FALSO do login do domínio do Jarvis (M13; ADR-056; mesmo desenho dos outros serviços falsos, ADR-037): o provedor OIDC de teste. Faz o
 * que o Google faz no fluxo "authorization code + PKCE" e ASSINA o `id_token` de verdade (RS256, chave de teste gerada na partida), para o
 * portão provar a validação de ponta a ponta sem tocar o Google real (INV-013).
 *
 *   GET  /.well-known/openid-configuration  o documento de descoberta
 *   GET  /jwks                              as chaves públicas
 *   GET  /authorize                         "o usuário escolhe a conta e consente": confere o app e devolve o código ao redirecionamento
 *   POST /token                             troca o código (uso único) pelo `id_token`, conferindo o client secret e o verificador do PKCE
 *
 * O teste manda no "usuário" (`signInAs`) e pode estragar o que o Google devolve (`tamper`) para provar que o portão recusa. Nunca guarda o client
 * secret nem o código em claro no registro de chamadas (o teste só vê o que importa: o PKCE conferiu? o segredo conferiu?).
 */
import { createHash, randomBytes, randomUUID } from 'node:crypto';
import type { IncomingMessage, ServerResponse } from 'node:http';
import { SignJWT, exportJWK, generateKeyPair, type CryptoKey, type JWK } from 'jose';

export interface FakeGoogleApp {
  clientId: string;
  clientSecret: string;
  /** Os redirecionamentos cadastrados no "Google Cloud" falso: qualquer outro é recusado (`redirect_uri_mismatch`). */
  redirectUris: readonly string[];
}

export interface FakeIdentity {
  email: string;
  /** Padrão: `true`. O Google manda booleano; versões antigas mandavam o texto. */
  emailVerified?: boolean | 'true' | 'false';
  sub?: string;
}

/** O que o teste pode estragar no que o "Google" devolve. */
export interface FakeGoogleTamper {
  /** `iss` que não é o do provedor. */
  wrongIssuer?: boolean;
  /** `aud` que não é o client id. */
  wrongAudience?: boolean;
  /** `exp` no passado. */
  expired?: boolean;
  /** `nonce` diferente do pedido. */
  wrongNonce?: boolean;
  /** Assina com uma chave que NÃO está no JWKS. */
  unknownKey?: boolean;
  /** Um token com `alg: none` (sem assinatura). */
  algNone?: boolean;
  /** Sem a claim `email`. */
  omitEmail?: boolean;
  /** A troca do código responde este status (erro do provedor). */
  tokenStatus?: number;
  /** O endereço de autorização responde este status em vez de redirecionar. */
  authorizeStatus?: number;
}

export interface FakeGoogleCall {
  path: string;
  /** Só o que importa, sem segredo nem código (INV-008). */
  detail: Record<string, string | boolean | null>;
}

interface IssuedCode {
  challenge: string;
  nonce: string;
  identity: FakeIdentity;
  clientId: string;
  redirectUri: string;
  used: boolean;
}

const b64u = (bytes: Uint8Array): string => Buffer.from(bytes).toString('base64url');

export interface FakeGoogleOptions {
  /** A origem do provedor: o `iss`, e onde a API busca o token e as chaves (`http://host:porta`). */
  origin: string;
  /** A origem que o NAVEGADOR enxerga, quando difere (a pilha de imagens: o navegador está fora da rede do Compose). Padrão: `origin`. */
  browserOrigin?: string;
  app: FakeGoogleApp;
}

export class FakeGoogle {
  readonly origin: string;
  browserOrigin: string;
  /** O app cadastrado no "Google Cloud" falso. O teste o (re)cadastra (`/__fake/app`): os redirecionamentos dependem da porta do navegador. */
  app: FakeGoogleApp;
  /** Quem o "usuário" é na próxima entrada. `null` = ele nega o consentimento. */
  identity: FakeIdentity | null = null;
  tamper: FakeGoogleTamper = {};
  readonly calls: FakeGoogleCall[] = [];
  readonly #codes = new Map<string, IssuedCode>();
  readonly #signing: CryptoKey;
  readonly #strangerKey: CryptoKey;
  readonly #jwk: JWK;
  readonly #kid = 'fake-google-key-1';

  private constructor(
    options: FakeGoogleOptions,
    signing: CryptoKey,
    stranger: CryptoKey,
    jwk: JWK,
  ) {
    this.origin = options.origin.replace(/\/+$/, '');
    this.browserOrigin = (options.browserOrigin ?? options.origin).replace(/\/+$/, '');
    this.app = options.app;
    this.#signing = signing;
    this.#strangerKey = stranger;
    this.#jwk = jwk;
  }

  static async create(options: FakeGoogleOptions): Promise<FakeGoogle> {
    const pair = await generateKeyPair('RS256', { extractable: true });
    const stranger = await generateKeyPair('RS256');
    const jwk = await exportJWK(pair.publicKey);
    return new FakeGoogle(options, pair.privateKey, stranger.privateKey, jwk);
  }

  signInAs(identity: FakeIdentity | null): void {
    this.identity = identity;
  }

  reset(): void {
    this.identity = null;
    this.tamper = {};
    this.calls.length = 0;
    this.#codes.clear();
  }

  get discovery(): Record<string, unknown> {
    return {
      issuer: this.origin,
      authorization_endpoint: `${this.browserOrigin}/authorize`,
      token_endpoint: `${this.origin}/token`,
      jwks_uri: `${this.origin}/jwks`,
      response_types_supported: ['code'],
      subject_types_supported: ['public'],
      id_token_signing_alg_values_supported: ['RS256'],
      scopes_supported: ['openid', 'email', 'profile'],
      code_challenge_methods_supported: ['S256'],
    };
  }

  get jwks(): { keys: JWK[] } {
    return { keys: [{ ...this.#jwk, kid: this.#kid, use: 'sig', alg: 'RS256' }] };
  }

  /** O que o teste vê (e o `GET /__fake/state` devolve). */
  state(): { calls: FakeGoogleCall[]; identity: string | null; tamper: FakeGoogleTamper } {
    return {
      calls: [...this.calls],
      identity: this.identity?.email ?? null,
      tamper: { ...this.tamper },
    };
  }

  // --- HTTP --------------------------------------------------------------------------------------
  async handle(request: IncomingMessage, response: ServerResponse): Promise<void> {
    const url = new URL(request.url ?? '/', this.origin);
    const method = request.method ?? 'GET';
    if (method === 'GET' && url.pathname === '/.well-known/openid-configuration') {
      return json(response, 200, this.discovery);
    }
    if (method === 'GET' && url.pathname === '/jwks') {
      this.calls.push({ path: '/jwks', detail: {} });
      return json(response, 200, this.jwks);
    }
    if (method === 'GET' && url.pathname === '/authorize') return this.#authorize(url, response);
    if (method === 'POST' && url.pathname === '/token') {
      return this.#token(await readForm(request), response);
    }
    return json(response, 404, { error: 'not_found' });
  }

  #authorize(url: URL, response: ServerResponse): void {
    const q = url.searchParams;
    const redirectUri = q.get('redirect_uri') ?? '';
    const detail: FakeGoogleCall['detail'] = {
      responseType: q.get('response_type'),
      scope: q.get('scope'),
      codeChallengeMethod: q.get('code_challenge_method'),
      hasState: (q.get('state') ?? '') !== '',
      hasNonce: (q.get('nonce') ?? '') !== '',
      clientIdOk: q.get('client_id') === this.app.clientId,
      redirectUriOk: this.app.redirectUris.includes(redirectUri),
      prompt: q.get('prompt'),
      accessType: q.get('access_type'),
    };
    this.calls.push({ path: '/authorize', detail });
    if (this.tamper.authorizeStatus !== undefined) {
      return json(response, this.tamper.authorizeStatus, { error: 'server_error' });
    }
    // Como o Google: um app ou um redirecionamento desconhecido é erro na tela do Google, nunca um redirecionamento.
    if (!detail.clientIdOk) return json(response, 400, { error: 'invalid_client' });
    if (!detail.redirectUriOk) return json(response, 400, { error: 'redirect_uri_mismatch' });
    if (
      q.get('response_type') !== 'code' ||
      q.get('code_challenge_method') !== 'S256' ||
      !(q.get('scope') ?? '').split(' ').includes('openid') ||
      !q.get('code_challenge') ||
      !q.get('state') ||
      !q.get('nonce')
    ) {
      return redirect(
        response,
        `${redirectUri}?${new URLSearchParams({ error: 'invalid_request', state: q.get('state') ?? '' })}`,
      );
    }
    if (this.identity === null) {
      return redirect(
        response,
        `${redirectUri}?${new URLSearchParams({ error: 'access_denied', state: q.get('state') as string })}`,
      );
    }
    const code = b64u(randomBytes(24));
    this.#codes.set(code, {
      challenge: q.get('code_challenge') as string,
      nonce: q.get('nonce') as string,
      identity: this.identity,
      clientId: q.get('client_id') as string,
      redirectUri,
      used: false,
    });
    redirect(
      response,
      `${redirectUri}?${new URLSearchParams({ code, state: q.get('state') as string })}`,
    );
  }

  async #token(form: URLSearchParams, response: ServerResponse): Promise<void> {
    const code = form.get('code') ?? '';
    const issued = this.#codes.get(code);
    const verifier = form.get('code_verifier') ?? '';
    const detail: FakeGoogleCall['detail'] = {
      grantType: form.get('grant_type'),
      clientIdOk: form.get('client_id') === this.app.clientId,
      clientSecretOk: form.get('client_secret') === this.app.clientSecret,
      redirectUriOk: issued !== undefined && form.get('redirect_uri') === issued.redirectUri,
      codeKnown: issued !== undefined,
      codeReused: issued?.used ?? null,
      pkceOk:
        issued !== undefined &&
        verifier !== '' &&
        b64u(createHash('sha256').update(verifier).digest()) === issued.challenge,
    };
    this.calls.push({ path: '/token', detail });
    if (this.tamper.tokenStatus !== undefined) {
      return json(response, this.tamper.tokenStatus, { error: 'server_error' });
    }
    // Como o Google: o ID ou a chave do cliente errados são `invalid_client` (401), antes de olhar o código; com eles certos e o código ruim,
    // `invalid_grant` (400). É o que o "Testar conexão" usa para provar o ID e a chave sem fazer login.
    if (!detail.clientIdOk || !detail.clientSecretOk) {
      return json(response, 401, { error: 'invalid_client', error_description: 'Unauthorized' });
    }
    if (
      form.get('grant_type') !== 'authorization_code' ||
      !detail.clientIdOk ||
      !detail.clientSecretOk ||
      issued === undefined ||
      issued.used ||
      !detail.redirectUriOk ||
      !detail.pkceOk
    ) {
      if (issued !== undefined) issued.used = true; // como o Google: um código usado de forma errada morre
      return json(response, 400, { error: 'invalid_grant' });
    }
    issued.used = true;
    return json(response, 200, {
      access_token: `fake-access-${randomUUID()}`,
      expires_in: 3599,
      scope: 'openid https://www.googleapis.com/auth/userinfo.email',
      token_type: 'Bearer',
      id_token: await this.#idToken(issued),
    });
  }

  async #idToken(issued: IssuedCode): Promise<string> {
    const now = Math.floor(Date.now() / 1000);
    const t = this.tamper;
    const claims: Record<string, unknown> = {
      azp: issued.clientId,
      email: issued.identity.email,
      email_verified: issued.identity.emailVerified ?? true,
      nonce: t.wrongNonce ? `${issued.nonce}x` : issued.nonce,
    };
    if (t.omitEmail) delete claims.email;
    if (t.algNone) {
      const part = (value: unknown): string =>
        Buffer.from(JSON.stringify(value)).toString('base64url');
      return `${part({ alg: 'none', typ: 'JWT' })}.${part({
        ...claims,
        iss: this.origin,
        aud: issued.clientId,
        sub: issued.identity.sub ?? '1000000000001',
        iat: now,
        exp: now + 3600,
      })}.`;
    }
    return new SignJWT(claims)
      .setProtectedHeader({
        alg: 'RS256',
        kid: t.unknownKey ? 'unknown-key' : this.#kid,
        typ: 'JWT',
      })
      .setIssuer(t.wrongIssuer ? 'https://evil.example' : this.origin)
      .setAudience(t.wrongAudience ? 'outro-cliente.apps.googleusercontent.com' : issued.clientId)
      .setSubject(issued.identity.sub ?? '1000000000001')
      .setIssuedAt(now)
      .setExpirationTime(t.expired ? now - 3600 : now + 3600)
      .sign(t.unknownKey ? this.#strangerKey : this.#signing);
  }
}

function json(response: ServerResponse, status: number, body: unknown): void {
  response.writeHead(status, { 'content-type': 'application/json', 'cache-control': 'no-store' });
  response.end(JSON.stringify(body));
}

function redirect(response: ServerResponse, location: string): void {
  response.writeHead(302, { location, 'cache-control': 'no-store' });
  response.end();
}

function readForm(request: IncomingMessage): Promise<URLSearchParams> {
  return new Promise((resolve, reject) => {
    const chunks: Buffer[] = [];
    let size = 0;
    request.on('data', (chunk: Buffer) => {
      size += chunk.length;
      if (size > 64 * 1024) {
        reject(new Error('corpo grande demais'));
        request.destroy();
        return;
      }
      chunks.push(chunk);
    });
    request.on('end', () => resolve(new URLSearchParams(Buffer.concat(chunks).toString('utf8'))));
    request.on('error', reject);
  });
}
