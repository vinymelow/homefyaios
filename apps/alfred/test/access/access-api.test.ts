/**
 * `GET /api/access` e `PUT /api/access/emails` (M13, T-1305; ADR-056 pontos 2, 5 e 8) e o "testar conexão" do login Google contra o Google falso:
 * a lista de e-mails é do dono, só com a passkey recente, vazia de origem, com teto, e cada mudança fica no Ledger mascarada (INV-008, INV-009, INV-011).
 */
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { API_PROBES } from '../../src/credentials/probes-api';
import { SoftwareAuthenticator } from '../auth/authenticator';
import { apiPut, get, newKey, registerFirstPasskey } from '../auth/flows';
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
let cookie: string;

beforeEach(async () => {
  t = await createGateApp();
  cookie = (
    await registerFirstPasskey(
      t,
      new SoftwareAuthenticator({ rpId: t.config.webauthn.rpId, origin: t.config.jarvisOrigin }),
    )
  ).cookie;
});
afterEach(async () => {
  await t.close();
});

const put = (emails: unknown, opts: { cookie?: string; key?: string } = {}) =>
  apiPut(
    t,
    '/api/access/emails',
    { emails },
    { cookie: opts.cookie ?? cookie, key: opts.key ?? newKey() },
  );
const state = async () => (await get(t, '/api/access', cookie)).json();
const loseStrong = () =>
  t.db.admin.query(`UPDATE sessions SET last_strong_at = now() - interval '6 minutes'`);
const events = async () =>
  (
    await t.db.admin.query<{ actor: string; payload: Record<string, unknown> }>(
      `SELECT actor, payload FROM events WHERE type = 'access.allowlist_changed' ORDER BY seq`,
    )
  ).rows;

describe('GET /api/access', () => {
  it('só com a sessão', async () => {
    expect((await get(t, '/api/access')).statusCode).toBe(401);
  });

  it('o estado: lista vazia de origem, a URI de redirecionamento fixa, a validade padrão e as origens com as passkeys de cada uma', async () => {
    const s = await state();
    expect(s).toMatchObject({
      gate: {
        state: 'no_allowlist',
        publicOrigin: GATE_ORIGIN,
        redirectUri: `${GATE_ORIGIN}/auth/google/callback`,
        sessionMinutes: 480,
        sessionMinutesSource: 'default',
      },
      allowedEmails: [],
      maxEmails: 5,
      updatedAt: null,
    });
    expect(s.origins).toEqual([
      { origin: t.config.jarvisOrigin, rpId: 'localhost', kind: 'primary', passkeys: 1 },
      { origin: GATE_ORIGIN, rpId: GATE_HOST, kind: 'public', passkeys: 0 },
    ]);
    // Nunca a credencial do Google.
    expect(JSON.stringify(s)).not.toContain(CLIENT_SECRET);
    expect(JSON.stringify(s)).not.toContain(CLIENT_ID);
  });

  it('o limite do dono aparece como a validade, com a origem "owner"', async () => {
    await t.db.admin.query(
      `INSERT INTO limits (key, value, updated_by) VALUES ('access.gate_session_minutes', 60, 'operator')`,
    );
    expect((await state()).gate).toMatchObject({
      sessionMinutes: 60,
      sessionMinutesSource: 'owner',
    });
  });
});

describe('PUT /api/access/emails', () => {
  it('exige a passkey recente ANTES de olhar o corpo (nada é gravado)', async () => {
    await loseStrong();
    const res = await put(['alguem@gmail.com']);
    expect(res.statusCode).toBe(403);
    expect(res.json<{ code: string }>().code).toBe('auth.recent_passkey_required');
    expect((await state()).allowedEmails).toEqual([]);
    const bad = await put('isto-nem-e-uma-lista');
    expect(bad.statusCode).toBe(403);
  });

  it('define a lista (normalizada em minúsculas), abre o portão e grava o evento mascarado', async () => {
    const res = await put(['  Vinycius.M.Melo@Gmail.com ']);
    expect(res.statusCode).toBe(200);
    expect(res.json()).toEqual({
      allowedEmails: ['vinycius.m.melo@gmail.com'],
      added: 1,
      removed: 0,
      changed: true,
    });
    const s = await state();
    expect(s.allowedEmails).toEqual(['vinycius.m.melo@gmail.com']);
    expect(s.gate.state).toBe('ready');
    expect(s.updatedAt).not.toBeNull();
    const logged = await events();
    expect(logged).toEqual([
      {
        actor: 'operator',
        payload: { count: 1, added: 1, removed: 0, emailsMasked: ['v***@gmail.com'] },
      },
    ]);
    expect(
      JSON.stringify((await t.db.admin.query('SELECT payload FROM events')).rows),
    ).not.toContain('vinycius.m.melo@gmail.com');
  });

  it('repetir a lista vigente não grava nada (nem evento); a mesma Idempotency-Key devolve a resposta guardada', async () => {
    const key = newKey();
    const first = await put([OWNER_EMAIL], { key });
    expect(first.json<{ changed: boolean }>().changed).toBe(true);
    const same = await put([OWNER_EMAIL]);
    expect(same.json()).toMatchObject({ changed: false, added: 0, removed: 0 });
    const replay = await put([OWNER_EMAIL], { key });
    expect(replay.headers['idempotency-replayed']).toBe('true');
    expect(await events()).toHaveLength(1);
    // A mesma chave com outro pedido é erro, nunca uma execução silenciosa.
    expect((await put(['outro@gmail.com'], { key })).statusCode).toBe(409);
  });

  it('trocar a lista tira o e-mail antigo (marca, não apaga) e derruba o cookie dele na hora', async () => {
    await put([OWNER_EMAIL]);
    const login = await t.signIn({ email: OWNER_EMAIL });
    expect(login.gateCookie).toBeDefined();
    expect(
      (await t.app.inject({ url: '/auth/google/check', headers: onGate(login.gateCookie) }))
        .statusCode,
    ).toBe(200);

    const swap = await put(['novo.dono@gmail.com']);
    expect(swap.json()).toMatchObject({ added: 1, removed: 1, changed: true });
    const rows = (
      await t.db.admin.query<{ email: string; removed: boolean }>(
        'SELECT email, removed_at IS NOT NULL AS removed FROM access_allowed_emails ORDER BY email COLLATE "C"',
      )
    ).rows;
    expect(rows).toEqual([
      { email: 'dono.teste@example.com', removed: true },
      { email: 'novo.dono@gmail.com', removed: false },
    ]);
    // O cookie do e-mail removido deixou de valer, sem esperar o cache de 30 s.
    expect(
      (await t.app.inject({ url: '/auth/google/check', headers: onGate(login.gateCookie) }))
        .statusCode,
    ).toBe(401);
    // E o e-mail removido não entra mais.
    expect((await t.signIn({ email: OWNER_EMAIL })).gateCookie).toBeUndefined();
    // Voltar a pôr o e-mail reativa a linha.
    await put([OWNER_EMAIL]);
    expect((await t.signIn({ email: OWNER_EMAIL })).gateCookie).toBeDefined();
  });

  it('esvaziar a lista fecha o portão (503): ninguém entra', async () => {
    await put([OWNER_EMAIL]);
    const login = await t.signIn({ email: OWNER_EMAIL });
    await put([]);
    expect((await state()).gate.state).toBe('no_allowlist');
    expect(
      (await t.app.inject({ url: '/auth/google/check', headers: onGate(login.gateCookie) }))
        .statusCode,
    ).toBe(503);
    const logged = await events();
    expect(logged.at(-1)?.payload).toMatchObject({ count: 0, removed: 1, emailsMasked: [] });
  });

  it('recusa mais de cinco, repetido, formato ruim e campo extra (400) sem gravar', async () => {
    const six = Array.from({ length: 6 }, (_, i) => `u${i}@gmail.com`);
    for (const body of [six, ['a@gmail.com', 'A@gmail.com'], ['sem-arroba'], 'nao-e-lista']) {
      expect((await put(body)).statusCode, JSON.stringify(body)).toBe(400);
    }
    const extra = await apiPut(t, '/api/access/emails', { emails: [], extra: 1 }, { cookie });
    expect(extra.statusCode).toBe(400);
    expect((await state()).allowedEmails).toEqual([]);
  });
});

describe('"Testar conexão" do login Google (Google falso)', () => {
  const env = (over: Record<string, string> = {}) => ({
    NODE_ENV: 'test',
    DATABASE_URL: t.config.databaseUrl,
    JARVIS_PUBLIC_ORIGIN: GATE_ORIGIN,
    GOOGLE_LOGIN_CLIENT_ID: CLIENT_ID,
    GOOGLE_LOGIN_CLIENT_SECRET: CLIENT_SECRET,
    GOOGLE_LOGIN_FAKE_URL: t.service.url,
    ...over,
  });
  const probe = API_PROBES['google_login.client_secret'];

  it('o ID e a chave certos: ok; o client id e o client secret usam o MESMO teste', async () => {
    expect(probe).toBeDefined();
    expect(API_PROBES['google_login.client_id']).toBe(probe);
    const result = await probe?.(env());
    expect(result?.ok).toBe(true);
    expect(result?.message).not.toContain(CLIENT_SECRET);
    // O Google falso viu a leitura das chaves e UM POST ao token com um código que ele não conhece.
    const paths = t.google.state().calls.map((c) => c.path);
    expect(paths).toEqual(['/jwks', '/token']);
    expect(t.google.state().calls[1]?.detail).toMatchObject({
      clientSecretOk: true,
      codeKnown: false,
    });
  });

  it('a chave errada: o Google responde invalid_client e o teste reprova sem repetir a chave', async () => {
    const wrongSecret = 'a-chave-errada-com-mais-de-dezesseis-caracteres';
    const result = await probe?.(env({ GOOGLE_LOGIN_CLIENT_SECRET: wrongSecret }));
    expect(result).toEqual({
      ok: false,
      message: 'O Google recusou o ID do cliente ou a chave secreta.',
    });
  });

  it('sem credencial ou sem domínio: diz o que falta, em Conexões', async () => {
    const missing = await probe?.(
      env({ GOOGLE_LOGIN_CLIENT_ID: '', GOOGLE_LOGIN_CLIENT_SECRET: '' }),
    );
    expect(missing?.ok).toBe(false);
    expect(missing?.message).toContain('Falta em Conexões');
    expect(missing?.message).toContain('Login Google');
    const noDomain = await probe?.(env({ JARVIS_PUBLIC_ORIGIN: '' }));
    expect(noDomain?.message).toContain('domínio do Jarvis não está configurado');
  });
});
