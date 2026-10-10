/**
 * Passkeys de ponta a ponta contra o servidor REAL, com um autenticador de software que assina de verdade:
 * bootstrap → registro → login → confirmação forte → novos aparelhos → revogação. E os caminhos de ataque.
 * Mecanismo de INV-016 (sessão e confirmação forte) e de INV-008 (nenhum segredo no log).
 */
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { createRateLimiter } from '../../src/http/rate-limit';
import { SESSION_COOKIE } from '../../src/auth/sessions';
import { createTestApp, TEST_ORIGIN, type TestApp } from '../http/app';
import { SoftwareAuthenticator } from './authenticator';
import {
  challengeOf,
  get,
  login,
  newBootstrapCode,
  post,
  reauth,
  registerFirstPasskey,
  sessionCookieOf,
} from './flows';

let t: TestApp;
const device = (options: Partial<ConstructorParameters<typeof SoftwareAuthenticator>[0]> = {}) =>
  new SoftwareAuthenticator({ rpId: t.config.webauthn.rpId, origin: TEST_ORIGIN, ...options });

beforeEach(async () => {
  t = await createTestApp();
});
afterEach(async () => {
  await t.close();
});

const count = async (table: string): Promise<number> =>
  (await t.db.admin.query<{ n: number }>(`SELECT count(*)::int AS n FROM ${table}`)).rows[0]?.n ??
  0;

describe('primeiro registro (bootstrap)', () => {
  it('antes de qualquer passkey, o estado pede o bootstrap', async () => {
    const res = await get(t, '/auth/session');
    expect(res.json()).toEqual({ authenticated: false, bootstrapRequired: true });
  });

  it('o código cria o operador, a passkey e já abre uma sessão com confirmação forte', async () => {
    const phone = device({ multiDevice: true });

    const { cookie, res } = await registerFirstPasskey(t, phone, { label: 'iPhone' });

    expect(res.json()).toMatchObject({
      passkey: { label: 'iPhone', deviceType: 'multiDevice', backedUp: true, lastUsedAt: null },
      session: { current: true },
    });
    expect(
      res.json<{ session: { strongUntil: string | null } }>().session.strongUntil,
    ).not.toBeNull();
    const stored = await t.db.admin.query(
      'SELECT credential_id, counter, transports, device_type FROM passkeys',
    );
    expect(stored.rows).toHaveLength(1);
    expect(stored.rows[0]).toMatchObject({
      counter: 0,
      transports: ['internal'],
      device_type: 'multiDevice',
    });
    expect(Buffer.compare(stored.rows[0].credential_id as Buffer, phone.credentialId)).toBe(0);
    expect(await count('operator')).toBe(1);

    const state = await get(t, '/auth/session', cookie);
    expect(state.json()).toMatchObject({
      authenticated: true,
      operator: { displayName: 'Operador' },
    });
    expect((await get(t, '/auth/session')).json()).toEqual({
      authenticated: false,
      bootstrapRequired: false,
    });
  });

  it('o cookie sai com HttpOnly, Secure, SameSite=Strict, Path=/ e 7 dias', async () => {
    const { res } = await registerFirstPasskey(t, device());

    const cookie = res.cookies.find((c) => c.name === SESSION_COOKIE);
    expect(cookie).toMatchObject({
      httpOnly: true,
      secure: true,
      sameSite: 'Strict',
      path: '/',
      maxAge: 604_800,
    });
    expect(cookie?.value.length).toBeGreaterThanOrEqual(40);
  });

  it('sem o código, não há registro', async () => {
    const res = await post(t, '/auth/register/options', {});
    expect(res.statusCode).toBe(401);
    expect(res.json()).toMatchObject({ code: 'auth.bootstrap_required' });
  });

  it('código errado não gera desafio nenhum', async () => {
    await newBootstrapCode(t);
    const res = await post(t, '/auth/register/options', {
      bootstrapCode: 'AAAAA-BBBBB-CCCCC-DDDDD',
    });
    expect(res.statusCode).toBe(401);
    expect(res.json()).toMatchObject({ code: 'auth.bootstrap_invalid' });
    expect(await count('webauthn_challenges')).toBe(0);
  });

  it('o código tolera minúsculas, espaços e os erros clássicos O/0 e I/1', async () => {
    const code = await newBootstrapCode(t);
    const sloppy = code.toLowerCase().replace(/-/g, ' ').replace(/0/g, 'o').replace(/1/g, 'l');
    const res = await post(t, '/auth/register/options', { bootstrapCode: sloppy });
    expect(res.statusCode).toBe(200);
  });

  it('é de uso único: depois de registrar, o mesmo código não abre outro registro', async () => {
    const code = await newBootstrapCode(t);
    await registerFirstPasskey(t, device(), { code });

    const again = await post(t, '/auth/register/options', { bootstrapCode: code });

    expect(again.statusCode).toBe(401);
    expect(again.json()).toMatchObject({ code: 'auth.bootstrap_invalid' });
  });

  it('vale 15 minutos: código vencido é recusado', async () => {
    const code = await newBootstrapCode(t);
    await t.db.admin.query(
      `UPDATE bootstrap_codes SET created_at = now() - interval '2 hours', expires_at = now() - interval '1 hour'`,
    );
    const res = await post(t, '/auth/register/options', { bootstrapCode: code });
    expect(res.statusCode).toBe(401);
  });

  it('gerar um código novo invalida o anterior', async () => {
    const first = await newBootstrapCode(t);
    const second = await newBootstrapCode(t);
    expect((await post(t, '/auth/register/options', { bootstrapCode: first })).statusCode).toBe(
      401,
    );
    expect((await post(t, '/auth/register/options', { bootstrapCode: second })).statusCode).toBe(
      200,
    );
  });

  it('dois registros simultâneos com o mesmo código: só um vence, o outro não deixa passkey nem sessão', async () => {
    const code = await newBootstrapCode(t);
    const a = device();
    const b = device();
    const optionsA = challengeOf(await post(t, '/auth/register/options', { bootstrapCode: code }));
    const optionsB = challengeOf(await post(t, '/auth/register/options', { bootstrapCode: code }));

    const [ra, rb] = await Promise.all([
      post(t, '/auth/register/verify', {
        challengeId: optionsA.challengeId,
        response: a.createCredential(optionsA.options.challenge),
      }),
      post(t, '/auth/register/verify', {
        challengeId: optionsB.challengeId,
        response: b.createCredential(optionsB.options.challenge),
      }),
    ]);

    expect([ra.statusCode, rb.statusCode].sort()).toEqual([200, 401]);
    expect(await count('passkeys')).toBe(1);
    expect(await count('sessions')).toBe(1);
  });

  it('registro com origem errada falha SEM queimar o código: dá para tentar de novo', async () => {
    const code = await newBootstrapCode(t);
    const opts = challengeOf(await post(t, '/auth/register/options', { bootstrapCode: code }));
    const bad = await post(t, '/auth/register/verify', {
      challengeId: opts.challengeId,
      response: device().createCredential(opts.options.challenge, {
        origin: 'https://evil.example',
      }),
    });
    expect(bad.statusCode).toBe(401);
    expect(bad.json()).toMatchObject({ code: 'auth.registration_failed' });
    expect(await count('passkeys')).toBe(0);

    await registerFirstPasskey(t, device(), { code }); // o mesmo código ainda vale
    expect(await count('passkeys')).toBe(1);
  });

  it.each([
    ['RP ID de outro domínio', { rpId: 'evil.example' }],
    ['desafio diferente do emitido', { challenge: 'ZGVzYWZpby1mb3JqYWRv' }],
  ])('registro com %s é recusado', async (_name, tamper) => {
    const code = await newBootstrapCode(t);
    const opts = challengeOf(await post(t, '/auth/register/options', { bootstrapCode: code }));
    const res = await post(t, '/auth/register/verify', {
      challengeId: opts.challengeId,
      response: device().createCredential(opts.options.challenge, tamper),
    });
    expect(res.statusCode).toBe(401);
    expect(await count('passkeys')).toBe(0);
  });

  it('autenticador que não verificou o usuário (sem biometria/PIN) é recusado', async () => {
    const code = await newBootstrapCode(t);
    const opts = challengeOf(await post(t, '/auth/register/options', { bootstrapCode: code }));
    const res = await post(t, '/auth/register/verify', {
      challengeId: opts.challengeId,
      response: device({ userVerified: false }).createCredential(opts.options.challenge),
    });
    expect(res.statusCode).toBe(401);
    expect(await count('passkeys')).toBe(0);
  });

  it('o desafio é de uso único e expira em 5 minutos', async () => {
    const code = await newBootstrapCode(t);
    const opts = challengeOf(await post(t, '/auth/register/options', { bootstrapCode: code }));
    const body = {
      challengeId: opts.challengeId,
      response: device().createCredential(opts.options.challenge, {
        origin: 'https://evil.example',
      }),
    };
    expect((await post(t, '/auth/register/verify', body)).statusCode).toBe(401);
    // O mesmo desafio, agora com uma resposta correta, já foi consumido na primeira tentativa.
    const retry = await post(t, '/auth/register/verify', {
      challengeId: opts.challengeId,
      response: device().createCredential(opts.options.challenge),
    });
    expect(retry.statusCode).toBe(400);
    expect(retry.json()).toMatchObject({ code: 'auth.challenge_invalid' });

    const second = challengeOf(await post(t, '/auth/register/options', { bootstrapCode: code }));
    await t.db.admin.query(
      `UPDATE webauthn_challenges SET created_at = now() - interval '10 minutes', expires_at = now() - interval '5 minutes'`,
    );
    const late = await post(t, '/auth/register/verify', {
      challengeId: second.challengeId,
      response: device().createCredential(second.options.challenge),
    });
    expect(late.statusCode).toBe(400);
    expect(late.json()).toMatchObject({ code: 'auth.challenge_invalid' });
  });
});

describe('login', () => {
  it('sem nenhuma passkey, avisa que falta o bootstrap', async () => {
    const res = await post(t, '/auth/login/options');
    expect(res.statusCode).toBe(409);
    expect(res.json()).toMatchObject({ code: 'auth.bootstrap_required' });
  });

  it('entra com a passkey: nova sessão com confirmação forte, contador e último uso gravados', async () => {
    const phone = device();
    await registerFirstPasskey(t, phone);

    const res = await login(t, phone);

    expect(res.statusCode).toBe(200);
    const cookie = sessionCookieOf(res);
    expect(cookie).toBeDefined();
    expect(res.json()).toMatchObject({ session: { current: true } });
    const row = (await t.db.admin.query('SELECT counter, last_used_at FROM passkeys')).rows[0];
    expect(row.counter).toBe(1); // o registro informa 0; o primeiro login informa 1
    expect(row.last_used_at).not.toBeNull();
    expect((await get(t, '/auth/session', cookie)).json()).toMatchObject({ authenticated: true });
  });

  it('cada login abre uma sessão nova (o token nunca se repete)', async () => {
    const phone = device();
    await registerFirstPasskey(t, phone);
    const a = sessionCookieOf(await login(t, phone));
    const b = sessionCookieOf(await login(t, phone));
    expect(a).not.toBe(b);
  });

  it('aparelhos que sempre informam contador 0 (Apple, Google) continuam entrando', async () => {
    const phone = device({ counterMode: 'zero', multiDevice: true });
    await registerFirstPasskey(t, phone);
    expect((await login(t, phone)).statusCode).toBe(200);
    expect((await login(t, phone)).statusCode).toBe(200);
  });

  it.each([
    ['assinatura adulterada', { corruptSignature: true }],
    ['origem de outro site (phishing)', { origin: 'https://hq-example.evil.example' }],
    ['RP ID de outro domínio', { rpId: 'evil.example' }],
    ['desafio diferente do emitido', { challenge: 'ZGVzYWZpby1mb3JqYWRv' }],
  ])('%s: 401 genérico e nenhuma sessão', async (_name, tamper) => {
    const phone = device();
    await registerFirstPasskey(t, phone);
    const sessionsBefore = await count('sessions');

    const res = await login(t, phone, tamper);

    expect(res.statusCode).toBe(401);
    expect(res.json()).toMatchObject({
      code: 'auth.login_failed',
      detail: 'Não foi possível confirmar a passkey.',
    });
    expect(sessionCookieOf(res)).toBeUndefined();
    expect(await count('sessions')).toBe(sessionsBefore);
  });

  it('passkey desconhecida recebe exatamente a mesma resposta de uma assinatura inválida', async () => {
    await registerFirstPasskey(t, device());
    const stranger = device();

    const res = await login(t, stranger);

    expect(res.statusCode).toBe(401);
    expect(res.json()).toMatchObject({
      code: 'auth.login_failed',
      detail: 'Não foi possível confirmar a passkey.',
    });
  });

  it('contador que volta (credencial clonada) é recusado', async () => {
    const phone = device();
    await registerFirstPasskey(t, phone);
    await login(t, phone); // contador do aparelho: 1
    await t.db.admin.query('UPDATE passkeys SET counter = 50');

    const res = await login(t, phone); // o aparelho informa 2, menos que o 50 que o servidor já viu

    expect(res.statusCode).toBe(401);
    expect(res.json()).toMatchObject({ code: 'auth.login_failed' });
  });

  it('aparelho que não verificou o usuário (sem biometria/PIN) não entra, mesmo com assinatura válida', async () => {
    const phone = device();
    await registerFirstPasskey(t, phone);
    phone.userVerified = false;

    const res = await login(t, phone);

    expect(res.statusCode).toBe(401);
    expect(res.json()).toMatchObject({ code: 'auth.login_failed' });
    expect(sessionCookieOf(res)).toBeUndefined();
  });

  it('passkey revogada não entra mais', async () => {
    const phone = device();
    const second = device();
    const { cookie } = await registerFirstPasskey(t, phone);
    await addPasskey(cookie, second);
    const id = (
      await t.db.admin.query<{ id: string }>('SELECT id FROM passkeys ORDER BY created_at LIMIT 1')
    ).rows[0]?.id;

    expect((await post(t, `/auth/passkeys/${id}/revoke`, {}, { cookie })).statusCode).toBe(204);

    expect((await login(t, phone)).statusCode).toBe(401);
    expect((await login(t, second)).statusCode).toBe(200);
  });

  it('o desafio de login não serve para confirmação forte, nem o contrário (propósito diferente)', async () => {
    const phone = device();
    const { cookie } = await registerFirstPasskey(t, phone);
    const loginOpts = challengeOf(await post(t, '/auth/login/options'));

    const res = await post(
      t,
      '/auth/reauth/verify',
      {
        challengeId: loginOpts.challengeId,
        response: phone.getAssertion(loginOpts.options.challenge),
      },
      { cookie },
    );

    expect(res.statusCode).toBe(401);
    expect(res.json()).toMatchObject({ code: 'auth.reauth_failed' });
  });
});

/** Registra uma passkey a mais, a partir de uma sessão com confirmação forte. */
async function addPasskey(cookie: string, authenticator: SoftwareAuthenticator, label?: string) {
  const opts = await post(t, '/auth/register/options', {}, { cookie });
  if (opts.statusCode !== 200) return opts;
  const { challengeId, options } = challengeOf(opts);
  return post(
    t,
    '/auth/register/verify',
    {
      challengeId,
      response: authenticator.createCredential(options.challenge),
      ...(label ? { label } : {}),
    },
    { cookie },
  );
}

describe('confirmação forte e novos aparelhos', () => {
  it('adicionar uma passkey exige confirmação forte: sessão sem ela recebe 403 até confirmar', async () => {
    const phone = device();
    const { cookie } = await registerFirstPasskey(t, phone);
    await t.db.admin.query(`UPDATE sessions SET last_strong_at = now() - interval '6 minutes'`);

    const denied = await post(t, '/auth/register/options', {}, { cookie });
    expect(denied.statusCode).toBe(403);
    expect(denied.json()).toMatchObject({ code: 'auth.recent_passkey_required' });

    const confirmed = await reauth(t, cookie, phone);
    expect(confirmed.statusCode).toBe(200);
    expect(Date.parse(confirmed.json<{ strongUntil: string }>().strongUntil)).toBeGreaterThan(
      Date.now(),
    );

    expect((await post(t, '/auth/register/options', {}, { cookie })).statusCode).toBe(200);
  });

  it('registra o notebook a partir do celular: duas passkeys, ambas entram', async () => {
    const phone = device();
    const laptop = device();
    const { cookie } = await registerFirstPasskey(t, phone, { label: 'iPhone' });

    const added = await addPasskey(cookie, laptop, 'MacBook');

    expect(added.statusCode).toBe(200);
    expect(added.json()).toMatchObject({ passkey: { label: 'MacBook' }, session: null });
    expect(await count('passkeys')).toBe(2);
    expect((await login(t, phone)).statusCode).toBe(200);
    expect((await login(t, laptop)).statusCode).toBe(200);
  });

  it('as opções de registro excluem as passkeys já registradas (o mesmo aparelho não registra duas vezes)', async () => {
    const phone = device();
    const { cookie } = await registerFirstPasskey(t, phone);

    const opts = challengeOf(await post(t, '/auth/register/options', {}, { cookie }));

    expect(
      (opts.options as { excludeCredentials?: { id: string }[] }).excludeCredentials?.map(
        (c) => c.id,
      ),
    ).toEqual([phone.id]);
    const dup = await post(
      t,
      '/auth/register/verify',
      { challengeId: opts.challengeId, response: phone.createCredential(opts.options.challenge) },
      { cookie },
    );
    expect(dup.statusCode).toBe(409);
    expect(dup.json()).toMatchObject({ code: 'auth.passkey_exists' });
  });

  it('o desafio de registro pertence à sessão que o pediu', async () => {
    const phone = device();
    const { cookie: sessionA } = await registerFirstPasskey(t, phone);
    const sessionB = sessionCookieOf(await login(t, phone)) as string;
    const opts = challengeOf(await post(t, '/auth/register/options', {}, { cookie: sessionA }));

    const res = await post(
      t,
      '/auth/register/verify',
      {
        challengeId: opts.challengeId,
        response: device().createCredential(opts.options.challenge),
      },
      { cookie: sessionB },
    );

    expect(res.statusCode).toBe(403);
    expect(res.json()).toMatchObject({ code: 'auth.challenge_mismatch' });
  });

  it('revogar passkey exige confirmação forte e nunca deixa o operador sem nenhuma', async () => {
    const phone = device();
    const laptop = device();
    const { cookie } = await registerFirstPasskey(t, phone);
    await addPasskey(cookie, laptop);
    const [first, second] = (
      await t.db.admin.query<{ id: string }>('SELECT id FROM passkeys ORDER BY created_at')
    ).rows.map((r) => r.id);

    await t.db.admin.query(`UPDATE sessions SET last_strong_at = now() - interval '6 minutes'`);
    const weak = await post(t, `/auth/passkeys/${first}/revoke`, {}, { cookie });
    expect(weak.statusCode).toBe(403);
    expect(weak.json()).toMatchObject({ code: 'auth.recent_passkey_required' });

    await reauth(t, cookie, phone);
    expect((await post(t, `/auth/passkeys/${first}/revoke`, {}, { cookie })).statusCode).toBe(204);
    const last = await post(t, `/auth/passkeys/${second}/revoke`, {}, { cookie });
    expect(last.statusCode).toBe(409);
    expect(last.json()).toMatchObject({ code: 'auth.last_passkey' });
    expect(await count('passkeys')).toBe(2); // revogada = marcada, nunca apagada
    expect(
      (await get(t, '/auth/passkeys', cookie)).json<{ passkeys: unknown[] }>().passkeys,
    ).toHaveLength(1);
  });

  it('confirmação forte sem verificação de usuário não renova nada', async () => {
    const phone = device();
    const { cookie } = await registerFirstPasskey(t, phone);
    await t.db.admin.query(`UPDATE sessions SET last_strong_at = now() - interval '6 minutes'`);
    phone.userVerified = false;

    expect((await reauth(t, cookie, phone)).statusCode).toBe(401);
    expect((await post(t, '/auth/register/options', {}, { cookie })).statusCode).toBe(403);
  });

  it('confirmação forte com assinatura inválida não renova nada', async () => {
    const phone = device();
    const { cookie } = await registerFirstPasskey(t, phone);
    await t.db.admin.query(`UPDATE sessions SET last_strong_at = now() - interval '6 minutes'`);

    const res = await reauth(t, cookie, phone, { corruptSignature: true });

    expect(res.statusCode).toBe(401);
    expect(res.json()).toMatchObject({ code: 'auth.reauth_failed' });
    expect((await post(t, '/auth/register/options', {}, { cookie })).statusCode).toBe(403);
  });
});

describe('limite de tentativas e sigilo', () => {
  it('rotas sem sessão têm limite de ritmo: passou, 429 com Retry-After', async () => {
    const limited = await createTestApp({
      extra: { authLimiter: createRateLimiter({ windowMs: 60_000, max: 3 }) },
    });
    try {
      for (let i = 0; i < 3; i += 1) {
        expect((await post(limited, '/auth/login/options')).statusCode).toBe(409); // sem passkey, mas dentro do limite
      }
      const blocked = await post(limited, '/auth/login/options');
      expect(blocked.statusCode).toBe(429);
      expect(blocked.json()).toMatchObject({ code: 'rate_limited' });
      expect(Number(blocked.headers['retry-after'])).toBeGreaterThanOrEqual(1);
    } finally {
      await limited.close();
    }
  });

  it('nem o token da sessão, nem o código de bootstrap, nem a chave pública vão para o log (INV-008)', async () => {
    const phone = device();
    const code = await newBootstrapCode(t);
    const { cookie } = await registerFirstPasskey(t, phone, { code });
    const loginCookie = sessionCookieOf(await login(t, phone)) as string;
    await get(t, '/auth/sessions', cookie);

    const logs = t.log.text();
    for (const secret of [cookie, loginCookie, code, code.replace(/-/g, ''), phone.id]) {
      expect(logs).not.toContain(secret);
    }
    expect(logs).toContain('passkey registrada'); // o evento de auditoria existe, sem o segredo
  });

  it('o banco guarda só o HMAC do token e do código, nunca o valor', async () => {
    const code = await newBootstrapCode(t);
    const { cookie } = await registerFirstPasskey(t, device(), { code });

    const session = (
      await t.db.admin.query<{ token_hash: Buffer }>('SELECT token_hash FROM sessions')
    ).rows[0];
    expect(session?.token_hash).toHaveLength(32);
    expect(session?.token_hash.toString('base64url')).not.toBe(cookie);
    expect(session?.token_hash.includes(Buffer.from(cookie))).toBe(false);
    const stored = (
      await t.db.admin.query<{ code_hash: Buffer }>('SELECT code_hash FROM bootstrap_codes')
    ).rows[0];
    expect(stored?.code_hash).toHaveLength(32);
    expect(stored?.code_hash.includes(Buffer.from(code.replace(/-/g, '')))).toBe(false);
  });
});
