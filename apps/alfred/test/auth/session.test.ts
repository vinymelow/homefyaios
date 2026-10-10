/**
 * INV-016 — Sessão conforme a Especificação (§11.4): cookie `hfy_session` HttpOnly/Secure/SameSite=Strict;
 * expira em 12 horas sem uso e em 7 dias no total; pode ser revogada; guarda no banco só o HMAC do token;
 * confirmação forte vale 5 minutos. Os relógios são os do banco, então os testes "viajam no tempo" mexendo nas
 * colunas, como um administrador faria, e chamam as rotas reais.
 */
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { SESSION_COOKIE, SessionStore } from '../../src/auth/sessions';
import { createTestApp, type TestApp } from '../http/app';
import { SoftwareAuthenticator } from './authenticator';
import { get, login, post, reauth, registerFirstPasskey, sessionCookieOf } from './flows';

let t: TestApp;
let phone: SoftwareAuthenticator;
let cookie: string;

beforeEach(async () => {
  t = await createTestApp();
  phone = new SoftwareAuthenticator({
    rpId: t.config.webauthn.rpId,
    origin: t.config.jarvisOrigin,
  });
  cookie = (await registerFirstPasskey(t, phone)).cookie;
});
afterEach(async () => {
  await t.close();
});

const isAuthenticated = async (token: string | undefined): Promise<boolean> =>
  (await get(t, '/auth/session', token)).json<{ authenticated: boolean }>().authenticated;

const setSession = (assignments: string): Promise<unknown> =>
  t.db.admin.query(`UPDATE sessions SET ${assignments}`);

describe('rotas protegidas', () => {
  it('sem cookie: 401 com code estável', async () => {
    const res = await get(t, '/auth/sessions');
    expect(res.statusCode).toBe(401);
    expect(res.json()).toMatchObject({ code: 'auth.session_required' });
  });

  it.each([
    ['token aleatório', 'x'.repeat(43)],
    ['token curto demais', 'abc'],
    ['token enorme', 'a'.repeat(5000)],
    ['token com a forma certa mas desconhecido', 'AAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAA'],
  ])('cookie inválido (%s): 401', async (_name, token) => {
    expect((await get(t, '/auth/sessions', token)).statusCode).toBe(401);
  });

  it('com a sessão certa: 200', async () => {
    expect((await get(t, '/auth/sessions', cookie)).statusCode).toBe(200);
  });
});

describe('expiração', () => {
  it('11 horas sem uso: ainda vale e renova o prazo ocioso', async () => {
    await setSession(`last_seen_at = now() - interval '11 hours'`);
    expect(await isAuthenticated(cookie)).toBe(true);
    const seen = (
      await t.db.admin.query<{ idle: number }>(
        `SELECT extract(epoch FROM now() - last_seen_at)::int AS idle FROM sessions`,
      )
    ).rows[0]?.idle;
    expect(seen).toBeLessThan(5); // foi "tocada": o prazo de 12 h recomeça
  });

  it('13 horas sem uso: morreu (12 h ociosas)', async () => {
    await setSession(`last_seen_at = now() - interval '13 hours'`);
    expect(await isAuthenticated(cookie)).toBe(false);
    expect((await get(t, '/auth/sessions', cookie)).statusCode).toBe(401);
  });

  it('uso contínuo não vence os 7 dias: no 8º dia morre mesmo ativa', async () => {
    await setSession(
      `created_at = now() - interval '8 days', absolute_expires_at = now() - interval '1 day'`,
    );
    expect(await isAuthenticated(cookie)).toBe(false);
  });

  it('6 dias e 23 horas, ativa: ainda vale', async () => {
    await setSession(
      `created_at = now() - interval '6 days 23 hours', absolute_expires_at = now() + interval '1 hour', last_seen_at = now() - interval '1 minute'`,
    );
    expect(await isAuthenticated(cookie)).toBe(true);
  });

  it('o prazo informado ao Jarvis é o que vencer primeiro', async () => {
    const info = (await get(t, '/auth/session', cookie)).json<{ session: { expiresAt: string } }>();
    const ms = Date.parse(info.session.expiresAt) - Date.now();
    expect(ms).toBeGreaterThan(11.9 * 3600_000);
    expect(ms).toBeLessThan(12.1 * 3600_000);

    await setSession(`absolute_expires_at = now() + interval '2 hours'`);
    const near = (await get(t, '/auth/session', cookie)).json<{ session: { expiresAt: string } }>();
    expect(Date.parse(near.session.expiresAt) - Date.now()).toBeLessThan(2.1 * 3600_000);
  });

  it('o último uso só é regravado depois de 1 minuto (nada de um UPDATE por requisição)', async () => {
    await setSession(`last_seen_at = now() - interval '30 seconds'`);
    const before = (await t.db.admin.query<{ s: Date }>('SELECT last_seen_at AS s FROM sessions'))
      .rows[0]?.s;
    await get(t, '/auth/sessions', cookie);
    const after = (await t.db.admin.query<{ s: Date }>('SELECT last_seen_at AS s FROM sessions'))
      .rows[0]?.s;
    expect(after).toEqual(before);

    await setSession(`last_seen_at = now() - interval '2 minutes'`);
    const stale = (await t.db.admin.query<{ s: Date }>('SELECT last_seen_at AS s FROM sessions'))
      .rows[0]?.s as Date;
    await get(t, '/auth/sessions', cookie);
    const touched = (await t.db.admin.query<{ s: Date }>('SELECT last_seen_at AS s FROM sessions'))
      .rows[0]?.s as Date;
    expect(touched.getTime()).toBeGreaterThan(stale.getTime() + 60_000);
  });
});

describe('revogação', () => {
  it('logout revoga no servidor e apaga o cookie no navegador', async () => {
    const res = await post(t, '/auth/logout', {}, { cookie });

    expect(res.statusCode).toBe(204);
    const cleared = res.cookies.find((c) => c.name === SESSION_COOKIE);
    expect(cleared).toMatchObject({
      value: '',
      httpOnly: true,
      secure: true,
      sameSite: 'Strict',
      path: '/',
    });
    expect(cleared?.expires?.getTime()).toBeLessThanOrEqual(Date.now());
    expect(await isAuthenticated(cookie)).toBe(false); // o mesmo token, copiado antes, também morreu
  });

  it('lista as sessões vivas e revoga outra (o aparelho perdido)', async () => {
    const other = sessionCookieOf(await login(t, phone)) as string;

    const list = (await get(t, '/auth/sessions', cookie)).json<{
      sessions: { id: string; current: boolean }[];
    }>();
    expect(list.sessions).toHaveLength(2);
    expect(list.sessions.filter((s) => s.current)).toHaveLength(1);
    const stolen = list.sessions.find((s) => !s.current);

    expect((await post(t, `/auth/sessions/${stolen?.id}/revoke`, {}, { cookie })).statusCode).toBe(
      204,
    );

    expect(await isAuthenticated(other)).toBe(false);
    expect(await isAuthenticated(cookie)).toBe(true);
    expect(
      (await get(t, '/auth/sessions', cookie)).json<{ sessions: unknown[] }>().sessions,
    ).toHaveLength(1);
  });

  it('revogar sessão inexistente: 404', async () => {
    const res = await post(
      t,
      '/auth/sessions/0197a5c0-0000-7000-8000-000000000000/revoke',
      {},
      { cookie },
    );
    expect(res.statusCode).toBe(404);
  });

  it('id de sessão que não é UUID: 400', async () => {
    expect((await post(t, '/auth/sessions/nao-e-uuid/revoke', {}, { cookie })).statusCode).toBe(
      400,
    );
  });
});

describe('confirmação forte', () => {
  const strongUntil = async (): Promise<string | null> =>
    (await get(t, '/auth/session', cookie)).json<{ session: { strongUntil: string | null } }>()
      .session.strongUntil;

  it('a sessão nasce confirmada por 5 minutos', async () => {
    const until = await strongUntil();
    const ms = Date.parse(until as string) - Date.now();
    expect(ms).toBeGreaterThan(4.9 * 60_000);
    expect(ms).toBeLessThanOrEqual(5 * 60_000);
  });

  it('depois de 5 minutos a confirmação some, e a passkey a renova', async () => {
    await setSession(`last_strong_at = now() - interval '5 minutes 1 second'`);
    expect(await strongUntil()).toBeNull();

    const res = await reauth(t, cookie, phone);
    expect(res.statusCode).toBe(200);
    expect(await strongUntil()).not.toBeNull();
  });

  it('só a passkey renova: a mera atividade da sessão não conta', async () => {
    await setSession(`last_strong_at = now() - interval '10 minutes'`);
    for (let i = 0; i < 3; i += 1) await get(t, '/auth/sessions', cookie);
    expect(await strongUntil()).toBeNull();
  });
});

describe('o que o banco guarda', () => {
  it('só o HMAC do token: outro segredo de servidor produz outro hash', async () => {
    const row = (await t.db.admin.query<{ token_hash: Buffer }>('SELECT token_hash FROM sessions'))
      .rows[0];
    const sameSecret = new SessionStore(t.pool, t.config.sessionSecret);
    const otherSecret = new SessionStore(t.pool, 'y'.repeat(48));

    expect(row?.token_hash).toHaveLength(32);
    expect(await sameSecret.authenticate(cookie)).not.toBeNull();
    expect(await otherSecret.authenticate(cookie)).toBeNull(); // trocar o segredo derruba todas as sessões
  });

  it('a limpeza apaga o que venceu há mais de um dia e preserva o resto', async () => {
    await login(t, phone); // uma segunda sessão, viva
    await setSession(`created_at = now() - interval '9 days'`); // ambas ficam "velhas", mas vivas pelo absolute
    await t.db.admin.query(
      `UPDATE sessions SET absolute_expires_at = now() - interval '2 days'
        WHERE id = (SELECT id FROM sessions ORDER BY created_at LIMIT 1)`,
    );
    const store = new SessionStore(t.pool, t.config.sessionSecret);

    expect(await store.purge()).toBe(1);
    expect((await t.db.admin.query('SELECT 1 FROM sessions')).rowCount).toBe(1);
  });
});
