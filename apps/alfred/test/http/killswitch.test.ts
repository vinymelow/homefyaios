/**
 * INV-015 — Subir o kill switch é livre; baixar exige o Jarvis com passkey recente (IMPLEMENTATION.md §11.2, §14.3).
 * O banco decide a direção (`raise_killswitch` só sobe, `lower_killswitch` só desce) e grava `killswitch.changed`
 * na mesma transação; a rota decide qual chamar e exige a confirmação forte ao descer.
 */
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { SESSION_COOKIE } from '../../src/auth/sessions';
import { SoftwareAuthenticator } from '../auth/authenticator';
import { apiPost, get, JARVIS_HEADERS, newKey, reauth, registerFirstPasskey } from '../auth/flows';
import { createTestApp, type TestApp } from './app';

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

const state = async () =>
  (await get(t, '/api/killswitch', cookie)).json<{
    level: number;
    changedBy: string;
    reason: string | null;
  }>();
const setLevel = (level: number, reason = 'teste') =>
  apiPost(t, '/api/killswitch', { level, reason }, { cookie });
const loseStrong = () =>
  t.db.admin.query(`UPDATE sessions SET last_strong_at = now() - interval '6 minutes'`);
const changeEvents = async () =>
  (
    await t.db.admin.query<{
      payload: { from: number; to: number; reason: string };
      actor: string;
    }>(`SELECT payload, actor FROM events WHERE type = 'killswitch.changed' ORDER BY seq`)
  ).rows;

describe('acesso', () => {
  it('sem sessão: 401, na leitura e na escrita', async () => {
    expect((await get(t, '/api/killswitch')).statusCode).toBe(401);
    const res = await apiPost(t, '/api/killswitch', { level: 1, reason: 'teste' });
    expect(res.statusCode).toBe(401);
  });

  it('com sessão mas sem CSRF (sem Origin ou X-Jarvis): 403, e nada muda', async () => {
    const res = await t.app.inject({
      method: 'POST',
      url: '/api/killswitch',
      headers: {
        cookie: `${SESSION_COOKIE}=${cookie}`,
        'content-type': 'application/json',
        'idempotency-key': newKey(),
      },
      payload: JSON.stringify({ level: 3, reason: 'forjado' }),
    });
    expect(res.statusCode).toBe(403);
    expect((await state()).level).toBe(0);
  });

  it('começa em 0 (normal)', async () => {
    expect(await state()).toMatchObject({ level: 0 });
  });
});

describe('subir (livre)', () => {
  it.each([1, 2, 3])('0 → %i: imediato, mesmo sem confirmação forte', async (level) => {
    await loseStrong();

    const res = await setLevel(level, 'gasto estranho');

    expect(res.statusCode).toBe(200);
    expect(res.json()).toEqual({ from: 0, to: level, changed: true });
    expect(await state()).toMatchObject({ level, changedBy: 'operator', reason: 'gasto estranho' });
  });

  it('grava killswitch.changed na mesma transação, com o operador e o motivo', async () => {
    await setLevel(2, 'campanha fora do esperado');

    const events = await changeEvents();
    expect(events).toHaveLength(1);
    expect(events[0]).toMatchObject({
      actor: 'operator',
      payload: { from: 0, to: 2, reason: 'campanha fora do esperado' },
    });
  });

  it('subir para o nível em que já está não muda nada e não grava evento', async () => {
    await setLevel(2);
    const res = await setLevel(2, 'de novo');
    expect(res.json()).toEqual({ from: 2, to: 2, changed: false });
    expect(await changeEvents()).toHaveLength(1);
  });
});

describe('baixar (passkey recente)', () => {
  beforeEach(async () => {
    await setLevel(3, 'parada de teste');
  });

  it('sem confirmação forte: 403 e o nível continua em 3', async () => {
    await loseStrong();

    const res = await setLevel(0, 'já olhei, pode voltar');

    expect(res.statusCode).toBe(403);
    expect(res.json()).toMatchObject({ code: 'auth.recent_passkey_required' });
    expect((await state()).level).toBe(3);
    expect(await changeEvents()).toHaveLength(1);
  });

  it('depois de confirmar com a passkey: desce e grava o motivo', async () => {
    await loseStrong();
    expect((await reauth(t, cookie, phone)).statusCode).toBe(200);

    const res = await setLevel(0, 'causa corrigida: token da Meta rotacionado');

    expect(res.statusCode).toBe(200);
    expect(res.json()).toEqual({ from: 3, to: 0, changed: true });
    expect(await state()).toMatchObject({
      level: 0,
      reason: 'causa corrigida: token da Meta rotacionado',
    });
    const events = await changeEvents();
    expect(events.at(-1)).toMatchObject({ actor: 'operator', payload: { from: 3, to: 0 } });
  });

  it('desce por etapas (3 → 2 → 1 → 0), cada uma com sua confirmação forte', async () => {
    for (const level of [2, 1, 0]) {
      await loseStrong();
      expect((await setLevel(level)).statusCode).toBe(403);
      await reauth(t, cookie, phone);
      expect((await setLevel(level)).statusCode).toBe(200);
    }
    expect((await state()).level).toBe(0);
  });

  it('a confirmação forte vale 5 minutos: dá para descer logo em seguida', async () => {
    await loseStrong();
    await reauth(t, cookie, phone);
    expect((await setLevel(1)).statusCode).toBe(200);
    expect((await setLevel(0)).statusCode).toBe(200);
  });

  it('o motivo é obrigatório e registrado: curto demais é 400', async () => {
    await reauth(t, cookie, phone);
    expect((await setLevel(0, 'ok')).statusCode).toBe(400);
    expect((await setLevel(0, '   ')).statusCode).toBe(400);
    expect((await state()).level).toBe(3);
  });
});

describe('baixar só a partir do nível que o dono viu (expectedLevel, INV-011)', () => {
  const lower = (level: number, expectedLevel: number | undefined, reason = 'vi e liberei') =>
    apiPost(
      t,
      '/api/killswitch',
      { level, reason, ...(expectedLevel === undefined ? {} : { expectedLevel }) },
      { cookie },
    );

  beforeEach(async () => {
    await setLevel(1, 'o dono viu este nível');
    await reauth(t, cookie, phone);
  });

  it('o nível visto é o atual: desce normalmente', async () => {
    const res = await lower(0, 1);
    expect(res.statusCode).toBe(200);
    expect(res.json()).toEqual({ from: 1, to: 0, changed: true });
  });

  it('um gatilho subiu para 3 enquanto o dono decidia: 409, o nível continua 3 e nenhum evento nasce', async () => {
    // O gatilho automático (scheduler) sobe de 1 para 3 depois que o dono viu o nível 1.
    await t.db.admin.query(
      `SELECT * FROM raise_killswitch(3::smallint, 'gasto por hora acima do teto', 'system', gen_random_uuid(), gen_random_uuid())`,
    );
    const eventsBefore = (await changeEvents()).length;

    const res = await lower(0, 1);

    expect(res.statusCode).toBe(409);
    expect(res.json()).toMatchObject({ code: 'killswitch.level_changed' });
    expect(res.json<{ detail: string }>().detail).toContain('mudou');
    expect((await state()).level).toBe(3);
    expect(await changeEvents()).toHaveLength(eventsBefore);
  });

  it('omitir expectedLevel mantém o comportamento anterior (ferramentas internas)', async () => {
    expect((await lower(0, undefined)).statusCode).toBe(200);
  });

  it('expectedLevel fora de 0 a 3 é recusado na validação', async () => {
    expect((await lower(0, 4)).statusCode).toBe(400);
  });

  it('o 409 não é guardado como resposta da chave: refazer com o nível certo, com chave nova, funciona', async () => {
    await t.db.admin.query(
      `SELECT * FROM raise_killswitch(2::smallint, 'gatilho', 'system', gen_random_uuid(), gen_random_uuid())`,
    );
    expect((await lower(0, 1)).statusCode).toBe(409);
    expect((await lower(0, 2)).statusCode).toBe(200); // o dono olhou de novo e viu 2
    expect((await state()).level).toBe(0);
  });
});

describe('validação', () => {
  it.each([4, -1, 1.5, '2', null])('nível %j é recusado', async (level) => {
    const res = await apiPost(t, '/api/killswitch', { level, reason: 'teste' }, { cookie });
    expect(res.statusCode).toBe(400);
    expect(res.json()).toMatchObject({ code: 'validation.failed' });
  });

  it('campo a mais é recusado (contratos estritos)', async () => {
    const res = await apiPost(
      t,
      '/api/killswitch',
      { level: 1, reason: 'teste', actor: 'system' },
      { cookie },
    );
    expect(res.statusCode).toBe(400);
  });
});

describe('Idempotency-Key (§11.1)', () => {
  it('é obrigatória em POST: sem ela, 400', async () => {
    const res = await t.app.inject({
      method: 'POST',
      url: '/api/killswitch',
      headers: { ...JARVIS_HEADERS, cookie: `${SESSION_COOKIE}=${cookie}` },
      payload: JSON.stringify({ level: 1, reason: 'teste' }),
    });
    expect(res.statusCode).toBe(400);
    expect(res.json()).toMatchObject({ code: 'idempotency.key_required' });
    expect((await state()).level).toBe(0);
  });

  it.each(['curta', 'tem espaço no meio da chave', 'ação-com-acento-12345', 'x'.repeat(201)])(
    'chave inválida (%#) é recusada',
    async (key) => {
      const res = await apiPost(
        t,
        '/api/killswitch',
        { level: 1, reason: 'teste' },
        { cookie, key },
      );
      expect(res.statusCode).toBe(400);
    },
  );

  it('repetir a chave com o mesmo pedido devolve a MESMA resposta, sem executar de novo', async () => {
    const key = newKey();
    const first = await apiPost(
      t,
      '/api/killswitch',
      { level: 2, reason: 'primeira' },
      { cookie, key },
    );
    const again = await apiPost(
      t,
      '/api/killswitch',
      { level: 2, reason: 'primeira' },
      { cookie, key },
    );

    expect(first.statusCode).toBe(200);
    expect(again.statusCode).toBe(200);
    expect(again.json()).toEqual(first.json());
    expect(first.headers['idempotency-replayed']).toBeUndefined();
    expect(again.headers['idempotency-replayed']).toBe('true');
    expect(await changeEvents()).toHaveLength(1); // um único evento
  });

  it('o replay devolve o resultado ORIGINAL mesmo que o nível tenha mudado depois', async () => {
    const key = newKey();
    await apiPost(t, '/api/killswitch', { level: 1, reason: 'primeira' }, { cookie, key });
    await setLevel(3, 'piorou');

    const again = await apiPost(
      t,
      '/api/killswitch',
      { level: 1, reason: 'primeira' },
      { cookie, key },
    );

    expect(again.json()).toEqual({ from: 0, to: 1, changed: true });
    expect((await state()).level).toBe(3);
  });

  it('a mesma chave com um pedido DIFERENTE é conflito (409), e o segundo pedido não executa', async () => {
    const key = newKey();
    await apiPost(t, '/api/killswitch', { level: 1, reason: 'primeira' }, { cookie, key });

    const res = await apiPost(
      t,
      '/api/killswitch',
      { level: 3, reason: 'outra coisa' },
      { cookie, key },
    );

    expect(res.statusCode).toBe(409);
    expect(res.json()).toMatchObject({ code: 'idempotency.key_reused' });
    expect((await state()).level).toBe(1);
  });

  it('o mesmo pedido com os campos em outra ordem conta como o mesmo pedido', async () => {
    const key = newKey();
    await apiPost(t, '/api/killswitch', { level: 2, reason: 'ordem' }, { cookie, key });
    const again = await apiPost(
      t,
      '/api/killswitch',
      { reason: 'ordem', level: 2 },
      { cookie, key },
    );
    expect(again.headers['idempotency-replayed']).toBe('true');
  });

  it('20 envios simultâneos da mesma chave executam uma única vez', async () => {
    const key = newKey();
    const results = await Promise.all(
      Array.from({ length: 20 }, () =>
        apiPost(t, '/api/killswitch', { level: 2, reason: 'rajada' }, { cookie, key }),
      ),
    );

    expect(results.every((r) => r.statusCode === 200)).toBe(true);
    // jsonb não preserva a ordem das chaves: o conteúdo é igual, o texto pode diferir.
    for (const r of results) expect(r.json()).toEqual({ from: 0, to: 2, changed: true });
    expect(results.filter((r) => r.headers['idempotency-replayed'] === 'true')).toHaveLength(19);
    expect(await changeEvents()).toHaveLength(1);
  });

  it('uma tentativa que falhou (403 por falta de passkey) não gasta a chave: repetir depois funciona', async () => {
    await setLevel(3);
    await loseStrong();
    const key = newKey();
    expect(
      (await apiPost(t, '/api/killswitch', { level: 0, reason: 'voltando' }, { cookie, key }))
        .statusCode,
    ).toBe(403);

    await reauth(t, cookie, phone);
    const retry = await apiPost(
      t,
      '/api/killswitch',
      { level: 0, reason: 'voltando' },
      { cookie, key },
    );

    expect(retry.statusCode).toBe(200);
    expect(retry.headers['idempotency-replayed']).toBeUndefined();
  });

  it('a resposta guardada vence em 24 horas', async () => {
    const key = newKey();
    await apiPost(t, '/api/killswitch', { level: 1, reason: 'primeira' }, { cookie, key });
    await t.db.admin.query(`UPDATE api_idempotency SET expires_at = now() - interval '1 second'`);

    const again = await apiPost(
      t,
      '/api/killswitch',
      { level: 1, reason: 'primeira' },
      { cookie, key },
    );

    expect(again.headers['idempotency-replayed']).toBeUndefined(); // venceu: executa de novo (aqui sem efeito: já é 1)
    expect(again.json()).toEqual({ from: 1, to: 1, changed: false });
  });
});
