/**
 * O portão Google do domínio do Jarvis (M13, T-1304; ADR-056) contra o servidor REAL e um Google FALSO que assina o `id_token` com uma chave de
 * teste: o fluxo (code + PKCE + state + nonce), a validação do token, a lista de e-mails, o cookie, o gancho por Host, o limite por IP, o Ledger e
 * o que NUNCA aparece em log nem no Ledger (INV-004, INV-008, INV-009, INV-011).
 */
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { FLOW_COOKIE, GATE_COOKIE } from '../../src/auth/access-gate/cookies';
import { createRateLimiter } from '../../src/http/rate-limit';
import { JARVIS_HEADERS } from '../auth/flows';
import {
  CLIENT_ID,
  CLIENT_SECRET,
  GATE_HOST,
  GATE_ORIGIN,
  OWNER_EMAIL,
  createGateApp,
  onGate,
  type GateApp,
} from './gate-app';

let t: GateApp;
let now: Date;
beforeEach(async () => {
  now = new Date();
  t = await createGateApp({ extra: { clock: () => now } });
});
afterEach(async () => {
  await t.close();
});

const events = async (type: string) =>
  (
    await t.db.admin.query<{
      actor: string;
      subject_type: string;
      payload: Record<string, unknown>;
    }>('SELECT actor, subject_type, payload FROM events WHERE type = $1 ORDER BY seq', [type])
  ).rows;

const ledgerText = async (): Promise<string> =>
  JSON.stringify((await t.db.admin.query('SELECT payload FROM events')).rows);

describe('sem credencial ou sem e-mail permitido, nada entra (INV-011)', () => {
  it('sem credencial do Google: o domínio responde 503 com a frase da Tailscale, em página e em JSON, e nada passa', async () => {
    const bare = await createGateApp({
      env: { GOOGLE_LOGIN_CLIENT_ID: '', GOOGLE_LOGIN_CLIENT_SECRET: '' },
    });
    try {
      expect(bare.config.accessGate.credentials).toBeNull();
      const page = await bare.app.inject({
        url: '/auth/google/entrar',
        headers: { host: GATE_HOST },
      });
      expect(page.statusCode).toBe(503);
      expect(page.body).toContain('Configure o login Google em Conexões, pela Tailscale');
      const api = await bare.app.inject({ url: '/api/overview', headers: { host: GATE_HOST } });
      expect(api.statusCode).toBe(503);
      expect(api.json<{ code: string }>().code).toBe('access.gate_unavailable');
      const html = await bare.app.inject({
        url: '/',
        headers: { host: GATE_HOST, accept: 'text/html' },
      });
      expect(html.statusCode).toBe(503);
      const start = await bare.app.inject({
        url: '/auth/google/start',
        headers: { host: GATE_HOST },
      });
      expect(start.statusCode).toBe(503);
      // A integração aparece desligada na tela Saúde, com o que falta.
      const gate = bare.config.integrations.find((i) => i.integration === 'access_gate');
      expect(gate).toMatchObject({ state: 'off' });
      expect(gate?.missing).toEqual(['google_login.client_id', 'google_login.client_secret']);
    } finally {
      await bare.close();
    }
  });

  it('com a credencial mas sem e-mail permitido: 503 pedindo o e-mail em Ajustes', async () => {
    const page = await t.app.inject({ url: '/auth/google/entrar', headers: { host: GATE_HOST } });
    expect(page.statusCode).toBe(503);
    expect(page.body).toContain('Defina o e-mail permitido em Ajustes, pela Tailscale');
    const check = await t.app.inject({ url: '/auth/google/check', headers: { host: GATE_HOST } });
    expect(check.statusCode).toBe(503);
  });

  it('com a lista vazia, mesmo um login do Google "certo" é negado (no_allowlist) e não deixa cookie', async () => {
    const r = await t.signIn({ email: OWNER_EMAIL });
    expect(r.start.statusCode).toBe(503); // o fluxo nem começa
    expect(r.gateCookie).toBeUndefined();
  });
});

describe('o fluxo: code + PKCE + state + nonce', () => {
  beforeEach(async () => {
    await t.allow(OWNER_EMAIL);
  });

  it('a tela de entrada é HTML sem script, com CSP fechada, e leva ao start', async () => {
    const page = await t.app.inject({ url: '/auth/google/entrar', headers: { host: GATE_HOST } });
    expect(page.statusCode).toBe(200);
    expect(page.body).toContain('Entrar com Google');
    expect(page.body).toContain('/auth/google/start');
    expect(page.body).not.toMatch(/<script/i);
    expect(page.headers['content-security-policy']).toContain("default-src 'none'");
    expect(page.headers['cache-control']).toContain('no-store');
  });

  it('o start manda ao Google com PKCE S256, state, nonce, só openid e e-mail e a URI de redirecionamento fixa', async () => {
    const r = await t.signIn({ email: OWNER_EMAIL });
    const url = new URL(r.authorizeUrl);
    expect(url.origin).toBe(t.service.url);
    expect(url.searchParams.get('client_id')).toBe(CLIENT_ID);
    expect(url.searchParams.get('redirect_uri')).toBe(`${GATE_ORIGIN}/auth/google/callback`);
    expect(url.searchParams.get('response_type')).toBe('code');
    expect(url.searchParams.get('scope')).toBe('openid email');
    expect(url.searchParams.get('code_challenge_method')).toBe('S256');
    expect(url.searchParams.get('code_challenge')).toMatch(/^[A-Za-z0-9_-]{43}$/);
    expect(url.searchParams.get('state')?.length).toBeGreaterThanOrEqual(30);
    expect(url.searchParams.get('nonce')?.length).toBeGreaterThanOrEqual(30);
    expect(url.searchParams.get('access_type')).toBeNull(); // sem refresh token
    // O verificador do PKCE e o client secret NÃO estão no endereço.
    expect(r.authorizeUrl).not.toContain('code_verifier');
    expect(r.authorizeUrl).not.toContain(CLIENT_SECRET);
    // O cookie do fluxo: HttpOnly, Secure, Lax, __Host- (sem Domain), 10 minutos.
    const flow = r.start.cookies.find((c) => c.name === FLOW_COOKIE);
    expect(flow).toMatchObject({
      httpOnly: true,
      secure: true,
      sameSite: 'Lax',
      path: '/',
      maxAge: 600,
    });
    expect(flow?.domain).toBeUndefined();
  });

  it('o e-mail certo entra: cookie do portão, redireciona para "/" e deixa o Ledger sem e-mail nem token', async () => {
    const r = await t.signIn({ email: OWNER_EMAIL });
    expect(r.callback.statusCode).toBe(302);
    expect(r.callback.headers.location).toBe('/');
    const gate = r.callback.cookies.find((c) => c.name === GATE_COOKIE);
    expect(gate).toMatchObject({ httpOnly: true, secure: true, sameSite: 'Lax', path: '/' });
    expect(gate?.domain).toBeUndefined();
    expect(gate?.name.startsWith('__Host-')).toBe(true);
    // O cookie do fluxo é apagado no callback (o `state` é de uma vez só).
    expect(r.callback.cookies.find((c) => c.name === FLOW_COOKIE)?.value).toBe('');

    const calls = t.google.state().calls;
    const token = calls.find((c) => c.path === '/token');
    expect(token?.detail).toMatchObject({
      grantType: 'authorization_code',
      clientIdOk: true,
      clientSecretOk: true,
      redirectUriOk: true,
      pkceOk: true,
    });
    expect(calls.find((c) => c.path === '/jwks')).toBeDefined(); // a assinatura foi conferida pelo JWKS

    const allowed = await events('access.gate.allowed');
    expect(allowed).toHaveLength(1);
    expect(allowed[0]).toMatchObject({
      actor: 'operator',
      subject_type: 'access_gate',
      payload: { emailMasked: 'd***@example.com', sessionMinutes: 480 },
    });
    expect(allowed[0]?.payload.emailHash).toMatch(/^[0-9a-f]{16}$/);
    const text = await ledgerText();
    expect(text).not.toContain(OWNER_EMAIL);
    expect(text).not.toContain(CLIENT_SECRET);
  });

  it('o e-mail é comparado em minúsculas (o Google devolve como a pessoa digitou)', async () => {
    const r = await t.signIn({ email: 'Dono.Teste@Example.COM' });
    expect(r.gateCookie).toBeDefined();
  });

  it('e-mail fora da lista é negado, com a página certa, sem cookie, e fica no Ledger mascarado', async () => {
    const r = await t.signIn({ email: 'intruso@example.com' });
    expect(r.callback.statusCode).toBe(403);
    expect(r.callback.body).toContain('Este e-mail não pode entrar');
    expect(r.gateCookie).toBeUndefined();
    const denied = await events('access.gate.denied');
    expect(denied).toHaveLength(1);
    expect(denied[0]).toMatchObject({
      actor: 'system',
      payload: { reason: 'email_not_allowed', emailMasked: 'i***@example.com' },
    });
    expect(await ledgerText()).not.toContain('intruso@example.com');
  });

  it.each([false, 'false'] as const)(
    'e-mail NÃO verificado pelo Google (%j) é negado',
    async (verified) => {
      const r = await t.signIn({ email: OWNER_EMAIL, emailVerified: verified });
      expect(r.gateCookie).toBeUndefined();
      expect((await events('access.gate.denied'))[0]?.payload.reason).toBe('email_not_verified');
    },
  );

  it('o Google antigo mandava "true" como texto: vale', async () => {
    expect(
      (await t.signIn({ email: OWNER_EMAIL, emailVerified: 'true' })).gateCookie,
    ).toBeDefined();
  });

  it('o usuário nega o consentimento no Google: negado (provider_error), sem repetir o que o Google disse', async () => {
    const r = await t.signIn(null);
    expect(r.callback.statusCode).toBe(400);
    expect(r.callback.body).not.toContain('access_denied');
    expect((await events('access.gate.denied'))[0]?.payload).toMatchObject({
      reason: 'provider_error',
      emailMasked: null,
      emailHash: null,
    });
  });

  it('um redirecionamento ao callback sempre termina em "/", nunca num endereço do parâmetro (sem redirecionamento aberto)', async () => {
    const r = await t.signIn({ email: OWNER_EMAIL });
    expect(r.callback.headers.location).toBe('/');
    const evil = await t.app.inject({
      url: '/auth/google/callback?code=x&state=y&next=https://evil.example&redirect=//evil.example',
      headers: { host: GATE_HOST },
    });
    expect(String(evil.headers.location ?? '')).not.toContain('evil');
  });
});

describe('o que o Google devolve é dado não confiável (INV-004)', () => {
  beforeEach(async () => {
    await t.allow(OWNER_EMAIL);
  });

  it.each([
    ['iss de outro emissor', { wrongIssuer: true }, 'token_invalid'],
    ['aud de outro cliente', { wrongAudience: true }, 'token_invalid'],
    ['token vencido', { expired: true }, 'token_invalid'],
    ['assinado por uma chave que não está no JWKS', { unknownKey: true }, 'token_invalid'],
    ['alg none (sem assinatura)', { algNone: true }, 'token_invalid'],
    ['sem a claim email', { omitEmail: true }, 'token_invalid'],
    ['nonce de outro pedido', { wrongNonce: true }, 'nonce_mismatch'],
    ['erro na troca do código', { tokenStatus: 500 }, 'token_exchange_failed'],
  ] as const)('%s é recusado (%s) e nenhum cookie nasce', async (_nome, tamper, reason) => {
    t.google.tamper = tamper;
    const r = await t.signIn({ email: OWNER_EMAIL });
    expect(r.gateCookie).toBeUndefined();
    expect(r.callback.statusCode).toBe(400);
    expect((await events('access.gate.denied'))[0]?.payload.reason).toBe(reason);
    expect(await events('access.gate.allowed')).toHaveLength(0);
  });

  it('um código já usado não vale de novo (repetir o callback com o mesmo cookie do fluxo)', async () => {
    const first = await t.signIn({ email: OWNER_EMAIL });
    expect(first.gateCookie).toBeDefined();
    const replay = await t.app.inject({
      url: first.callbackUrl.replace(GATE_ORIGIN, ''),
      headers: { host: GATE_HOST, cookie: `${FLOW_COOKIE}=${first.flowCookie}` },
    });
    expect(replay.cookies.find((c) => c.name === GATE_COOKIE)).toBeUndefined();
    expect((await events('access.gate.denied'))[0]?.payload.reason).toBe('token_exchange_failed');
  });

  it('o state que não confere é recusado (state_invalid); o código nem chega a ser trocado', async () => {
    const r = await t.signIn({ email: OWNER_EMAIL }, { state: 'um-state-que-nao-e-o-meu' });
    expect(r.gateCookie).toBeUndefined();
    expect((await events('access.gate.denied'))[0]?.payload.reason).toBe('state_invalid');
    expect(t.google.state().calls.filter((c) => c.path === '/token')).toHaveLength(0);
  });

  it('sem o cookie do fluxo (login CSRF: o link de um atacante aberto no navegador da vítima) é recusado', async () => {
    const r = await t.signIn({ email: OWNER_EMAIL }, { dropFlowCookie: true });
    expect(r.gateCookie).toBeUndefined();
    // Recusado, mas SEM linha no Ledger: um pedido solto ao callback (sem ter começado o login) não pode encher um registro que nunca se apaga (G-199).
    expect(await events('access.gate.denied')).toHaveLength(0);
  });

  it('o fluxo que passou de 10 minutos venceu (state_expired)', async () => {
    const started = await t.app.inject({ url: '/auth/google/start', headers: { host: GATE_HOST } });
    const flow = started.cookies.find((c) => c.name === FLOW_COOKIE)?.value;
    const state = new URL(String(started.headers.location)).searchParams.get('state');
    now = new Date(now.getTime() + 11 * 60_000);
    const late = await t.app.inject({
      url: `/auth/google/callback?code=abc&state=${state}`,
      headers: { host: GATE_HOST, cookie: `${FLOW_COOKIE}=${flow}` },
    });
    expect(late.statusCode).toBe(400);
    expect((await events('access.gate.denied'))[0]?.payload.reason).toBe('state_expired');
  });

  it('um cookie de fluxo adulterado ou de outro uso não vale', async () => {
    const started = await t.app.inject({ url: '/auth/google/start', headers: { host: GATE_HOST } });
    const flow = started.cookies.find((c) => c.name === FLOW_COOKIE)?.value as string;
    const forged = `${flow.slice(0, -4)}AAAA`;
    const state = new URL(String(started.headers.location)).searchParams.get('state');
    const res = await t.app.inject({
      url: `/auth/google/callback?code=abc&state=${state}`,
      headers: { host: GATE_HOST, cookie: `${FLOW_COOKIE}=${forged}` },
    });
    expect(res.statusCode).toBe(400);
    expect((await events('access.gate.denied'))[0]?.payload.reason).toBe('state_invalid');
  });
});

describe('o cookie do portão e o gancho por Host', () => {
  let gate: string;
  beforeEach(async () => {
    await t.allow(OWNER_EMAIL);
    gate = (await t.signIn({ email: OWNER_EMAIL })).gateCookie as string;
  });

  it('com o cookie a conferência passa (200); sem ele, 302 para a entrada (navegação), 401 (API) ou 401 (SSE)', async () => {
    const ok = await t.app.inject({ url: '/auth/google/check', headers: onGate(gate) });
    expect(ok.statusCode).toBe(200);

    const nav = await t.app.inject({
      url: '/auth/google/check',
      headers: onGate(undefined, {
        accept: 'text/html,application/xhtml+xml',
        'x-forwarded-method': 'GET',
      }),
    });
    expect(nav.statusCode).toBe(302);
    expect(nav.headers.location).toBe('/auth/google/entrar');

    const api = await t.app.inject({ url: '/auth/google/check', headers: onGate() });
    expect(api.statusCode).toBe(401);
    expect(api.json<{ code: string }>().code).toBe('access.gate_required');

    const sse = await t.app.inject({
      url: '/auth/google/check',
      headers: onGate(undefined, { accept: 'text/event-stream' }),
    });
    expect(sse.statusCode).toBe(401);

    // Uma chamada de API que NÃO é navegação, mesmo pedindo HTML, não ganha redirecionamento (POST do formulário).
    const post = await t.app.inject({
      url: '/auth/google/check',
      headers: onGate(undefined, { accept: 'text/html', 'x-forwarded-method': 'POST' }),
    });
    expect(post.statusCode).toBe(401);
  });

  it('TODA rota do host do domínio exige o cookie, mesmo que a borda deixe passar: API, auth, SSE, saúde e o que não existe', async () => {
    for (const url of [
      '/api/overview',
      '/api/stream',
      '/auth/session',
      '/auth/login/options',
      '/healthz',
      '/readyz',
      '/qualquer/coisa',
      '/',
    ]) {
      const res = await t.app.inject({ url, headers: onGate() });
      expect(res.statusCode, url).toBe(401);
      expect(res.json<{ code: string }>().code, url).toBe('access.gate_required');
    }
    // Um POST com a origem certa também: o portão vem antes de qualquer rota.
    const post = await t.app.inject({
      method: 'POST',
      url: '/auth/login/options',
      headers: { ...onGate(), ...JARVIS_HEADERS, origin: GATE_ORIGIN },
      payload: '{}',
    });
    expect(post.statusCode).toBe(401);
    expect(post.json<{ code: string }>().code).toBe('access.gate_required');
  });

  it('passado o portão, a rota segue para a passkey (a segunda camada): sem sessão, 401 de sessão', async () => {
    const res = await t.app.inject({ url: '/api/overview', headers: onGate(gate) });
    expect(res.statusCode).toBe(401);
    expect(res.json<{ code: string }>().code).toBe('auth.session_required');
    const session = await t.app.inject({ url: '/auth/session', headers: onGate(gate) });
    expect(session.statusCode).toBe(200);
  });

  it('outro Host (a Tailscale, o endereço interno da API) NÃO passa pelo portão', async () => {
    for (const host of [
      'localhost:3000',
      'homefy.tailc1f529.ts.net',
      'alfred-api:3001',
      '127.0.0.1:3001',
    ]) {
      const res = await t.app.inject({ url: '/api/overview', headers: { host } });
      expect(res.json<{ code: string }>().code, host).toBe('auth.session_required');
    }
  });

  it('um X-Forwarded-Host de um proxy de confiança troca o host que vale (é o que o Caddy manda)', async () => {
    const res = await t.app.inject({
      url: '/api/overview',
      headers: { host: '127.0.0.1:3001', 'x-forwarded-host': GATE_HOST },
      remoteAddress: '127.0.0.1',
    });
    expect(res.json<{ code: string }>().code).toBe('access.gate_required');
  });

  it('cookie adulterado, de outro segredo ou vencido não vale', async () => {
    const tampered = `${gate.slice(0, -4)}AAAA`;
    expect(
      (await t.app.inject({ url: '/auth/google/check', headers: onGate(tampered) })).statusCode,
    ).toBe(401);
    expect(
      (await t.app.inject({ url: '/auth/google/check', headers: onGate('lixo.lixo.lixo') }))
        .statusCode,
    ).toBe(401);
    // Um cookie do fluxo não serve de cookie do portão (chaves derivadas diferentes).
    const started = await t.app.inject({ url: '/auth/google/start', headers: { host: GATE_HOST } });
    const flow = started.cookies.find((c) => c.name === FLOW_COOKIE)?.value as string;
    expect(
      (await t.app.inject({ url: '/auth/google/check', headers: onGate(flow) })).statusCode,
    ).toBe(401);
    // Vencido: 9 horas depois (a validade padrão é 8 h).
    now = new Date(now.getTime() + 9 * 60 * 60_000);
    expect(
      (await t.app.inject({ url: '/auth/google/check', headers: onGate(gate) })).statusCode,
    ).toBe(401);
  });

  it('um cookie de OUTRA instalação (outro SESSION_SECRET) não vale', async () => {
    const other = await createGateApp({
      env: { SESSION_SECRET: 'outro-segredo-de-sessao-com-mais-de-32-caracteres-xx' },
    });
    try {
      await other.allow(OWNER_EMAIL);
      const foreign = (await other.signIn({ email: OWNER_EMAIL })).gateCookie as string;
      expect(
        (await t.app.inject({ url: '/auth/google/check', headers: onGate(foreign) })).statusCode,
      ).toBe(401);
    } finally {
      await other.close();
    }
  });

  it('tirar o e-mail da lista derruba o cookie dele', async () => {
    await t.db.admin.query(`UPDATE access_allowed_emails SET removed_at = now()`);
    now = new Date(now.getTime() + 31_000); // o conjunto em memória vale 30 s
    const res = await t.app.inject({ url: '/auth/google/check', headers: onGate(gate) });
    // Sem nenhum e-mail na lista o portão inteiro fecha (503), e ninguém passa.
    expect(res.statusCode).toBe(503);
  });

  it('sair apaga o cookie do portão; sair da passkey no domínio apaga os dois', async () => {
    const out = await t.app.inject({
      method: 'POST',
      url: '/auth/google/logout',
      headers: { ...onGate(gate), ...JARVIS_HEADERS, origin: GATE_ORIGIN },
      payload: '{}',
    });
    expect(out.statusCode).toBe(204);
    expect(out.cookies.find((c) => c.name === GATE_COOKIE)?.value).toBe('');
    // Sem a origem certa o POST é barrado antes (CSRF), como qualquer rota que muda estado.
    const csrf = await t.app.inject({
      method: 'POST',
      url: '/auth/google/logout',
      headers: { ...onGate(gate), ...JARVIS_HEADERS, origin: 'https://evil.example' },
      payload: '{}',
    });
    expect(csrf.statusCode).toBe(403);
  });
});

describe('a validade do cookie é um teto do dono', () => {
  beforeEach(async () => {
    await t.allow(OWNER_EMAIL);
  });

  it('sem teto vale o padrão de configuração (480 min); com o teto do dono, o dele, no cookie e no Ledger', async () => {
    const first = await t.signIn({ email: OWNER_EMAIL });
    const c1 = first.callback.cookies.find((c) => c.name === GATE_COOKIE);
    expect((c1?.expires?.getTime() ?? 0) - now.getTime()).toBeGreaterThan(479 * 60_000);
    expect((c1?.expires?.getTime() ?? 0) - now.getTime()).toBeLessThanOrEqual(480 * 60_000 + 1000);

    await t.db.admin.query(
      `INSERT INTO limits (key, value, updated_by) VALUES ('access.gate_session_minutes', 30, 'operator')`,
    );
    const second = await t.signIn({ email: OWNER_EMAIL });
    const c2 = second.callback.cookies.find((c) => c.name === GATE_COOKIE);
    expect((c2?.expires?.getTime() ?? 0) - now.getTime()).toBeLessThanOrEqual(30 * 60_000 + 1000);
    expect((await events('access.gate.allowed')).map((e) => e.payload.sessionMinutes)).toEqual([
      480, 30,
    ]);
    // 31 minutos depois, o cookie curto venceu.
    now = new Date(now.getTime() + 31 * 60_000);
    expect(
      (await t.app.inject({ url: '/auth/google/check', headers: onGate(second.gateCookie) }))
        .statusCode,
    ).toBe(401);
  });
});

describe('limite de tentativas por IP', () => {
  it('as rotas abertas do portão respondem 429 depois do limite; a conferência da borda não é limitada', async () => {
    const limited = await createGateApp({
      extra: { gateLimiter: createRateLimiter({ windowMs: 60_000, max: 3 }) },
    });
    try {
      await limited.allow(OWNER_EMAIL);
      const codes: number[] = [];
      for (let i = 0; i < 5; i += 1) {
        codes.push(
          (await limited.app.inject({ url: '/auth/google/start', headers: { host: GATE_HOST } }))
            .statusCode,
        );
      }
      expect(codes).toEqual([302, 302, 302, 429, 429]);
      for (let i = 0; i < 20; i += 1) {
        expect(
          (await limited.app.inject({ url: '/auth/google/check', headers: onGate() })).statusCode,
        ).toBe(401);
      }
    } finally {
      await limited.close();
    }
  });
});

describe('nada de segredo no log nem no Ledger (INV-008)', () => {
  it('nem o client secret, nem o id_token, nem o código, nem o verificador, nem o cookie, nem o e-mail inteiro', async () => {
    await t.allow(OWNER_EMAIL);
    const ok = await t.signIn({ email: OWNER_EMAIL });
    t.google.tamper = { tokenStatus: 500 };
    await t.signIn({ email: OWNER_EMAIL });
    t.google.tamper = { unknownKey: true };
    await t.signIn({ email: OWNER_EMAIL });
    const logs = t.log.text();
    const ledger = await ledgerText();
    const code = new URL(ok.callbackUrl).searchParams.get('code') as string;
    for (const secret of [
      CLIENT_SECRET,
      ok.gateCookie as string,
      ok.flowCookie as string,
      code,
      OWNER_EMAIL,
    ]) {
      expect(logs, 'log').not.toContain(secret);
      expect(ledger, 'ledger').not.toContain(secret);
    }
    expect(t.config.accessGate.credentials?.clientSecret).toBe(CLIENT_SECRET);
  });
});
