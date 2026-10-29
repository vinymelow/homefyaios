/**
 * Convite de primeiro acesso (M11, T-1115; ADR-051 ponto 2; IMPLEMENTATION.md §17.6): o link de uso único que registra a passkey de um aparelho,
 * emitido pelo terminal (`alfred invite`, `install.sh`) ou pelos Ajustes com passkey recente. Contra o servidor REAL, com um autenticador de
 * software que assina de verdade.
 */
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import {
  generateInviteToken,
  inviteUrl,
  issueAccessCode,
  normalizeBootstrapCode,
} from '../../src/auth/bootstrap';
import { createTestApp, TEST_ORIGIN, type TestApp } from '../http/app';
import { SoftwareAuthenticator } from './authenticator';
import { challengeOf, login, post, reauth, registerFirstPasskey, sessionCookieOf } from './flows';

let t: TestApp;
const device = () =>
  new SoftwareAuthenticator({ rpId: t.config.webauthn.rpId, origin: TEST_ORIGIN });

beforeEach(async () => {
  t = await createTestApp();
});
afterEach(async () => {
  await t.close();
});

const cliInvite = async (): Promise<{ token: string; id: string }> => {
  const issued = await issueAccessCode(t.pool, t.config.sessionSecret, {
    kind: 'invite',
    ttlMinutes: t.config.system.inviteTtlMinutes,
    via: 'cli',
  });
  return { token: issued.secret, id: issued.id };
};

async function registerWith(token: string, authenticator: SoftwareAuthenticator) {
  const opts = await post(t, '/auth/register/options', { bootstrapCode: token });
  if (opts.statusCode !== 200) return opts;
  const { challengeId, options } = challengeOf(opts);
  return post(t, '/auth/register/verify', {
    challengeId,
    response: authenticator.createCredential(options.challenge),
  });
}

const events = async (type: string) =>
  (
    await t.db.admin.query<{ actor: string; payload: Record<string, unknown>; subject_id: string }>(
      'SELECT actor, payload, subject_id FROM events WHERE type = $1 ORDER BY seq',
      [type],
    )
  ).rows;

describe('o link', () => {
  it('30 caracteres sem ambiguidade (150 bits), o segredo no fragmento', () => {
    const token = generateInviteToken();
    expect(token).toMatch(/^[0-9A-HJKMNP-TV-Z]{5}(-[0-9A-HJKMNP-TV-Z]{5}){5}$/);
    expect(normalizeBootstrapCode(token)).toHaveLength(30);
    const url = new URL(inviteUrl('https://hq.example.ts.net/', token));
    expect(url.pathname).toBe('/convite');
    expect(url.search).toBe('');
    expect(url.hash).toBe(`#${token}`);
  });
});

describe('primeiro acesso pelo convite', () => {
  it('o convite do terminal registra a passkey do celular, abre a sessão e fica no Ledger sem o segredo', async () => {
    const { token, id } = await cliInvite();
    const res = await registerWith(token, device());
    expect(res.statusCode).toBe(200);
    expect(sessionCookieOf(res)).toBeTruthy();

    const issued = await events('auth.invite_issued');
    expect(issued).toHaveLength(1);
    expect(issued[0]).toMatchObject({
      actor: 'system',
      subject_id: id,
      payload: { inviteId: id, kind: 'invite', via: 'cli' },
    });
    const registered = await events('auth.passkey_registered');
    expect(registered).toHaveLength(1);
    expect(registered[0]).toMatchObject({
      actor: 'operator',
      payload: { via: 'invite', inviteId: id },
    });
    const ledger = JSON.stringify((await t.db.admin.query('SELECT payload FROM events')).rows);
    expect(ledger).not.toContain(normalizeBootstrapCode(token));
    expect(ledger).not.toContain(token);
  });

  it('é de uso único: o mesmo link não registra outro aparelho', async () => {
    const { token } = await cliInvite();
    expect((await registerWith(token, device())).statusCode).toBe(200);
    const again = await post(t, '/auth/register/options', { bootstrapCode: token });
    expect(again.statusCode).toBe(401);
    expect(again.json()).toMatchObject({ code: 'auth.bootstrap_invalid' });
  });

  it('vence: o link vencido não abre registro', async () => {
    const { token } = await cliInvite();
    await t.db.admin.query(
      `UPDATE bootstrap_codes SET created_at = now() - interval '2 days', expires_at = now() - interval '1 minute'`,
    );
    expect((await post(t, '/auth/register/options', { bootstrapCode: token })).statusCode).toBe(
      401,
    );
  });

  it('um convite novo invalida o anterior', async () => {
    const first = await cliInvite();
    const second = await cliInvite();
    expect(
      (await post(t, '/auth/register/options', { bootstrapCode: first.token })).statusCode,
    ).toBe(401);
    expect((await registerWith(second.token, device())).statusCode).toBe(200);
  });
});

describe('convidar outro aparelho pelos Ajustes', () => {
  it('exige sessão com passkey recente; o link registra o notebook; as duas passkeys entram', async () => {
    const phone = device();
    const laptop = device();
    const { cookie } = await registerFirstPasskey(t, phone);

    expect((await post(t, '/auth/invites')).statusCode).toBe(401);
    await t.db.admin.query(`UPDATE sessions SET last_strong_at = now() - interval '6 minutes'`);
    const denied = await post(t, '/auth/invites', {}, { cookie });
    expect(denied.statusCode).toBe(403);
    expect(denied.json()).toMatchObject({ code: 'auth.recent_passkey_required' });

    expect((await reauth(t, cookie, phone)).statusCode).toBe(200);
    const res = await post(t, '/auth/invites', {}, { cookie });
    expect(res.statusCode).toBe(200);
    expect(res.headers['cache-control']).toBe('no-store');
    const { url, expiresAt } = res.json<{ url: string; expiresAt: string }>();
    const minutes = (Date.parse(expiresAt) - Date.now()) / 60_000;
    expect(Math.round(minutes)).toBe(t.config.system.inviteTtlMinutes);
    const link = new URL(url);
    expect(link.origin).toBe(t.config.jarvisOrigin);

    expect((await registerWith(link.hash.slice(1), laptop)).statusCode).toBe(200);
    expect((await login(t, phone)).statusCode).toBe(200);
    expect((await login(t, laptop)).statusCode).toBe(200);

    const issued = await events('auth.invite_issued');
    expect(issued.at(-1)).toMatchObject({ actor: 'operator', payload: { via: 'session' } });
    const registered = (await events('auth.passkey_registered')).map((e) => e.payload.via);
    expect(registered).toEqual(['bootstrap_code', 'invite']);
  });

  it('o link nunca vai para o log', async () => {
    const phone = device();
    const { cookie } = await registerFirstPasskey(t, phone);
    const res = await post(t, '/auth/invites', {}, { cookie });
    const token = new URL(res.json<{ url: string }>().url).hash.slice(1);
    expect(t.log.text()).not.toContain(token);
    expect(t.log.text()).not.toContain(normalizeBootstrapCode(token));
  });
});
