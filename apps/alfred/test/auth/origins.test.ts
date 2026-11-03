/**
 * Passkey por origem (M13, T-1303; ADR-056 ponto 6): a lista FECHADA de pares (origem, RP ID), o `rp_id` guardado em cada credencial, o convite que
 * vale na origem escolhida e o CSRF com mais de uma origem. Contra o servidor REAL e um autenticador de software que assina de verdade.
 */
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { issueAccessCode } from '../../src/auth/bootstrap';
import { backfillPasskeyRpId } from '../../src/auth/passkeys';
import { ConfigError, loadApiConfig } from '../../src/config';
import { createTestApp, TEST_ORIGIN, type TestApp } from '../http/app';
import { SoftwareAuthenticator } from './authenticator';
import { challengeOf, get, post, registerFirstPasskey } from './flows';

const PUBLIC_ORIGIN = 'https://jarvis.exemplo.test';
const PUBLIC_RP = 'jarvis.exemplo.test';

let t: TestApp;
beforeEach(async () => {
  t = await createTestApp({ env: { JARVIS_PUBLIC_ORIGIN: PUBLIC_ORIGIN } });
});
afterEach(async () => {
  await t.close();
});

const primaryDevice = () =>
  new SoftwareAuthenticator({ rpId: t.config.webauthn.rpId, origin: TEST_ORIGIN });
const publicDevice = () => new SoftwareAuthenticator({ rpId: PUBLIC_RP, origin: PUBLIC_ORIGIN });
const at = (origin: string) => ({ origin });

/** Registra a passkey de um aparelho NA origem dada, com o convite de uso único. */
async function registerOn(origin: string, device: SoftwareAuthenticator) {
  const issued = await issueAccessCode(t.pool, t.config.sessionSecret, {
    kind: 'invite',
    ttlMinutes: 60,
    via: 'cli',
  });
  const opts = await post(
    t,
    '/auth/register/options',
    { bootstrapCode: issued.secret },
    { headers: at(origin) },
  );
  if (opts.statusCode !== 200) return opts;
  const { challengeId, options } = challengeOf(opts);
  return post(
    t,
    '/auth/register/verify',
    { challengeId, response: device.createCredential(options.challenge) },
    { headers: at(origin) },
  );
}

async function loginOn(origin: string, device: SoftwareAuthenticator) {
  const opts = await post(t, '/auth/login/options', {}, { headers: at(origin) });
  if (opts.statusCode !== 200) return opts;
  const { challengeId, options } = challengeOf(opts);
  return post(
    t,
    '/auth/login/verify',
    { challengeId, response: device.getAssertion(options.challenge) },
    { headers: at(origin) },
  );
}

const rpIds = async (): Promise<(string | null)[]> =>
  (
    await t.db.admin.query<{ rp_id: string | null }>(
      'SELECT rp_id FROM passkeys ORDER BY created_at',
    )
  ).rows.map((r) => r.rp_id);

describe('a configuração da lista fechada', () => {
  it('a origem primária vem primeiro; o domínio tem o próprio host como RP ID', () => {
    expect(t.config.webauthn.origins).toEqual([
      { origin: TEST_ORIGIN, rpId: 'localhost', kind: 'primary' },
      { origin: PUBLIC_ORIGIN, rpId: PUBLIC_RP, kind: 'public' },
    ]);
    expect(t.config.webauthn.rpId).toBe('localhost');
    expect(t.config.jarvisOrigin).toBe(TEST_ORIGIN);
  });

  it('sem JARVIS_PUBLIC_ORIGIN há só a origem primária (o estado de antes)', () => {
    const cfg = loadApiConfig({ NODE_ENV: 'test', DATABASE_URL: 'postgres://x:y@h:5432/d' });
    expect(cfg.webauthn.origins).toHaveLength(1);
    expect(cfg.accessGate.publicOrigin).toBeNull();
  });

  it.each([
    ['o mesmo host da primária', 'http://localhost:3999'],
    ['um endereço IP', 'https://203.0.113.9'],
    ['com caminho', 'https://jarvis.exemplo.test/app'],
    ['sem ser uma URL', 'jarvis'],
  ])('recusa JARVIS_PUBLIC_ORIGIN %s', (_nome, value) => {
    expect(() =>
      loadApiConfig({
        NODE_ENV: 'test',
        DATABASE_URL: 'postgres://x:y@h:5432/d',
        JARVIS_PUBLIC_ORIGIN: value,
      }),
    ).toThrow(ConfigError);
  });
});

describe('cada credencial guarda o RP ID em que nasceu', () => {
  it('a passkey registrada na primária fica com o RP ID dela; a do domínio, com o do domínio', async () => {
    await registerFirstPasskey(t, primaryDevice());
    const res = await registerOn(PUBLIC_ORIGIN, publicDevice());
    expect(res.statusCode).toBe(200);
    expect(res.json<{ passkey: { rpId: string } }>().passkey.rpId).toBe(PUBLIC_RP);
    expect(await rpIds()).toEqual(['localhost', PUBLIC_RP]);
  });

  it('uma passkey criada para o RP de uma origem não registra em outra (o navegador a emitiria com o RP errado)', async () => {
    // O aparelho do domínio tentando registrar na Tailscale: o clientData diz outra origem.
    const res = await registerOn(TEST_ORIGIN, publicDevice());
    expect(res.statusCode).toBe(401);
    expect(await rpIds()).toEqual([]);
  });
});

describe('as passkeys de antes da migração', () => {
  it('o preenchimento torna explícito o RP ID da primária, é idempotente e não mexe no que já tem RP ID', async () => {
    await registerFirstPasskey(t, primaryDevice());
    await registerOn(PUBLIC_ORIGIN, publicDevice());
    await t.db.admin.query(`UPDATE passkeys SET rp_id = NULL WHERE rp_id = 'localhost'`);
    expect(await rpIds()).toEqual([null, PUBLIC_RP]);
    expect(await backfillPasskeyRpId(t.pool, t.config.webauthn.rpId)).toBe(1);
    expect(await rpIds()).toEqual(['localhost', PUBLIC_RP]);
    expect(await backfillPasskeyRpId(t.pool, t.config.webauthn.rpId)).toBe(0);
  });
});

describe('a passkey só vale na origem em que nasceu', () => {
  it('entrar: a da Tailscale não entra no domínio, e a do domínio não entra na Tailscale', async () => {
    const tail = primaryDevice();
    const dom = publicDevice();
    await registerFirstPasskey(t, tail);
    expect((await registerOn(PUBLIC_ORIGIN, dom)).statusCode).toBe(200);

    expect((await loginOn(TEST_ORIGIN, tail)).statusCode).toBe(200);
    expect((await loginOn(PUBLIC_ORIGIN, dom)).statusCode).toBe(200);
    // Mesmo com a assinatura válida para o RP certo, o servidor recusa a credencial na origem errada.
    expect((await loginOn(PUBLIC_ORIGIN, tail)).statusCode).toBe(401);
    expect((await loginOn(TEST_ORIGIN, dom)).statusCode).toBe(401);
  });

  it('uma credencial de antes da migração (rp_id nulo) vale na primária e NÃO no domínio', async () => {
    const tail = primaryDevice();
    await registerFirstPasskey(t, tail);
    await t.db.admin.query('UPDATE passkeys SET rp_id = NULL');
    expect((await loginOn(TEST_ORIGIN, tail)).statusCode).toBe(200);
    // No domínio ainda não há passkey: o login nem começa.
    const options = await post(t, '/auth/login/options', {}, { headers: at(PUBLIC_ORIGIN) });
    expect(options.statusCode).toBe(409);
    expect(options.json<{ detail: string }>().detail).toContain('Convidar outro aparelho');
  });

  it('a confirmação forte oferece só as passkeys do RP em que o dono está', async () => {
    const tail = primaryDevice();
    const dom = publicDevice();
    const first = await registerFirstPasskey(t, tail);
    await registerOn(PUBLIC_ORIGIN, dom);

    const onPrimary = await post(t, '/auth/reauth/options', {}, { cookie: first.cookie });
    expect(
      onPrimary.json<{ options: { allowCredentials: unknown[] } }>().options.allowCredentials,
    ).toHaveLength(1);

    const session = await loginOn(PUBLIC_ORIGIN, dom);
    const cookie = session.cookies.find((c) => c.name === 'hfy_session')?.value as string;
    const onPublic = await post(
      t,
      '/auth/reauth/options',
      {},
      { cookie, headers: at(PUBLIC_ORIGIN) },
    );
    const allowed = onPublic.json<{ options: { allowCredentials: { id: string }[] } }>().options
      .allowCredentials;
    expect(allowed).toHaveLength(1);
    expect(allowed[0]?.id).toBe(dom.credentialId.toString('base64url'));
  });

  it('não se revoga a última passkey da reserva (a Tailscale), mesmo havendo uma no domínio', async () => {
    const first = await registerFirstPasskey(t, primaryDevice());
    await registerOn(PUBLIC_ORIGIN, publicDevice());
    const list = (await get(t, '/auth/passkeys', first.cookie)).json<{
      passkeys: { id: string; rpId: string }[];
    }>();
    const primary = list.passkeys.find((p) => p.rpId === 'localhost');
    // `requireStrong` já vale: o registro abriu a sessão com a confirmação forte.
    const res = await post(t, `/auth/passkeys/${primary?.id}/revoke`, {}, { cookie: first.cookie });
    expect(res.statusCode).toBe(409);
    expect(res.json<{ code: string }>().code).toBe('auth.last_passkey');
    // A do domínio pode sair: a reserva continua.
    const domain = list.passkeys.find((p) => p.rpId === PUBLIC_RP);
    expect(
      (await post(t, `/auth/passkeys/${domain?.id}/revoke`, {}, { cookie: first.cookie }))
        .statusCode,
    ).toBe(204);
  });
});

describe('o estado da entrada por origem', () => {
  it('a primária enxerga a passkey dela; o host do domínio, não (o portão fecha a rota antes: ver access-gate.test.ts)', async () => {
    await registerFirstPasskey(t, primaryDevice());
    const onPrimary = await t.app.inject({
      url: '/auth/session',
      headers: { host: 'localhost:3000' },
    });
    expect(onPrimary.json()).toEqual({ authenticated: false, bootstrapRequired: false });
  });
});

describe('o convite vale na origem escolhida', () => {
  it('"Onde usar": o link sai na origem pedida; sem pedir, na de quem pediu; origem fora da lista é recusada', async () => {
    const first = await registerFirstPasskey(t, primaryDevice());
    const ask = (body: unknown, origin = TEST_ORIGIN) =>
      post(t, '/auth/invites', body, { cookie: first.cookie, headers: at(origin) });

    const chosen = await ask({ origin: PUBLIC_ORIGIN });
    expect(chosen.statusCode).toBe(200);
    expect(new URL(chosen.json<{ url: string }>().url).origin).toBe(PUBLIC_ORIGIN);
    expect(new URL(chosen.json<{ url: string }>().url).pathname).toBe('/convite');

    const sameAsRequester = await ask({});
    expect(new URL(sameAsRequester.json<{ url: string }>().url).origin).toBe(TEST_ORIGIN);

    const outside = await ask({ origin: 'https://evil.exemplo.test' });
    expect(outside.statusCode).toBe(400);
    expect(outside.json<{ code: string }>().code).toBe('auth.invite_origin');
  });

  it('o convite do domínio cria a passkey do domínio, que entra no domínio', async () => {
    const first = await registerFirstPasskey(t, primaryDevice());
    const invite = await post(
      t,
      '/auth/invites',
      { origin: PUBLIC_ORIGIN },
      { cookie: first.cookie },
    );
    const token = new URL(invite.json<{ url: string }>().url).hash.slice(1);
    const dom = publicDevice();
    const opts = await post(
      t,
      '/auth/register/options',
      { bootstrapCode: token },
      { headers: at(PUBLIC_ORIGIN) },
    );
    const { challengeId, options } = challengeOf(opts);
    const done = await post(
      t,
      '/auth/register/verify',
      { challengeId, response: dom.createCredential(options.challenge) },
      { headers: at(PUBLIC_ORIGIN) },
    );
    expect(done.statusCode).toBe(200);
    expect((await loginOn(PUBLIC_ORIGIN, dom)).statusCode).toBe(200);
  });
});

describe('CSRF com mais de uma origem', () => {
  it('aceita qualquer origem da lista e recusa as outras (sem importar a que parece parente)', async () => {
    const send = (origin: string | undefined) =>
      t.app.inject({
        method: 'POST',
        url: '/auth/login/options',
        headers: {
          'content-type': 'application/json',
          'x-jarvis': '1',
          ...(origin === undefined ? {} : { origin }),
        },
        payload: '{}',
      });
    // Sem passkey o login responde 409; o que importa é que passou do CSRF (403).
    expect((await send(TEST_ORIGIN)).statusCode).toBe(409);
    expect((await send(PUBLIC_ORIGIN)).statusCode).toBe(409);
    for (const bad of [
      'https://jarvis.exemplo.test.evil.com',
      'http://jarvis.exemplo.test',
      'null',
      undefined,
    ]) {
      expect((await send(bad)).statusCode, String(bad)).toBe(403);
    }
  });
});
