/**
 * `PUT /api/limits/:key` (IMPLEMENTATION.md §11.2; ADR-040; G-94) — o dono define o teto diário de minutos de voz.
 *
 *   INV-011 a tabela `limits` sai vazia: o teto só existe depois que o dono o define, e só com a lista fechada de chaves;
 *   INV-009 cada mudança grava `limit.changed` com o valor de antes e o de depois, na mesma transação do valor;
 *   INV-016 exige a sessão, o CSRF e a passkey recente (mexer num teto é decisão sobre dinheiro);
 *   INV-026 é por esta rota que o dono define o teto diário de minutos de voz, sem o qual não há sessão de voz.
 */
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { SoftwareAuthenticator } from '../auth/authenticator';
import { apiPut, registerFirstPasskey } from '../auth/flows';
import { createTestApp, type TestApp } from './app';

let t: TestApp;
let cookie: string;

beforeEach(async () => {
  t = await createTestApp();
  const phone = new SoftwareAuthenticator({
    rpId: t.config.webauthn.rpId,
    origin: t.config.jarvisOrigin,
  });
  cookie = (await registerFirstPasskey(t, phone)).cookie;
});
afterEach(async () => {
  await t.close();
});

const KEY = 'voice.daily_minutes_cap';
const URL = `/api/limits/${KEY}`;
const put = (value: unknown, extra: Record<string, unknown> = {}, key?: string) =>
  apiPut(t, URL, { value, ...extra }, { cookie, ...(key === undefined ? {} : { key }) });
const stored = async () =>
  (
    await t.db.admin.query<{ value: string; updated_by: string }>(
      `SELECT value::text AS value, updated_by FROM limits WHERE key = $1`,
      [KEY],
    )
  ).rows;
const changes = async () =>
  (
    await t.db.admin.query<{ actor: string; subject_id: string; payload: unknown }>(
      `SELECT actor, subject_id, payload FROM events WHERE type = 'limit.changed' ORDER BY seq`,
    )
  ).rows;
const loseStrong = () =>
  t.db.admin.query(`UPDATE sessions SET last_strong_at = now() - interval '6 minutes'`);

describe('acesso', () => {
  it('sem sessão: 401, e nada é gravado', async () => {
    const res = await apiPut(t, URL, { value: 30 });
    expect(res.statusCode).toBe(401);
    expect(await stored()).toEqual([]);
  });

  it('sem a passkey recente: 403 `auth.recent_passkey_required`, e nada é gravado', async () => {
    await loseStrong();
    const res = await put(30);
    expect(res.statusCode).toBe(403);
    expect(res.json()).toMatchObject({ code: 'auth.recent_passkey_required' });
    expect(await stored()).toEqual([]);
    expect(await changes()).toEqual([]);
  });

  it('sem a passkey recente, nem a lista de chaves nem as faixas vazam: a chave inventada também dá 403', async () => {
    await loseStrong();
    const res = await apiPut(t, '/api/limits/nao.existe', { value: 1 }, { cookie });
    expect(res.statusCode).toBe(403);
  });
});

describe('o que a rota aceita', () => {
  it('a tabela sai vazia: nenhum teto nasce com valor inventado (INV-011)', async () => {
    expect(await stored()).toEqual([]);
  });

  it('define o teto pela primeira vez: grava o valor, `updated_by` e um `limit.changed` de `null` para o valor', async () => {
    const res = await put(30, { reason: 'primeiro teto da voz' });

    expect(res.statusCode).toBe(200);
    expect(res.json()).toMatchObject({ key: KEY, value: 30, previous: null, changed: true });
    expect(await stored()).toEqual([{ value: '30', updated_by: 'operator' }]);
    expect(await changes()).toEqual([
      {
        actor: 'operator',
        subject_id: KEY,
        payload: { limitKey: KEY, from: null, to: 30, reason: 'primeiro teto da voz' },
      },
    ]);
  });

  it('muda o teto: o evento traz o valor de antes e o de depois', async () => {
    await put(30);
    const res = await put(45);

    expect(res.json()).toMatchObject({ value: 45, previous: 30, changed: true });
    expect((await changes()).map((e) => e.payload)).toEqual([
      { limitKey: KEY, from: null, to: 30, reason: null },
      { limitKey: KEY, from: 30, to: 45, reason: null },
    ]);
    expect(await stored()).toEqual([{ value: '45', updated_by: 'operator' }]);
  });

  it('repetir o valor atual não grava nada nem emite evento', async () => {
    await put(30);
    const res = await put(30);

    expect(res.statusCode).toBe(200);
    expect(res.json()).toMatchObject({ value: 30, previous: 30, changed: false });
    expect(await changes()).toHaveLength(1);
  });

  it('zero é aceito: é o jeito de desligar o que gasta', async () => {
    expect((await put(0)).statusCode).toBe(200);
    expect(await stored()).toEqual([{ value: '0', updated_by: 'operator' }]);
  });

  it('a mesma Idempotency-Key não grava duas vezes', async () => {
    const key = 'teto-voz-repetido-0001';
    await put(30, {}, key);
    const again = await put(30, {}, key);

    expect(again.headers['idempotency-replayed']).toBe('true');
    expect(await changes()).toHaveLength(1);
  });

  it('duas definições simultâneas se enfileiram: cada uma registra o "de antes" que de fato viu', async () => {
    await Promise.all([put(20), put(25)]);
    const froms = (await changes()).map((e) => (e.payload as { from: number | null }).from);
    expect(froms).toHaveLength(2);
    expect(froms[0]).toBeNull();
    expect([20, 25]).toContain(froms[1]);
  });
});

describe('o que a rota recusa (400, nada gravado)', () => {
  it('chave fora da lista fechada', async () => {
    const res = await apiPut(
      t,
      '/api/limits/ads.daily_spend_cap_cents',
      { value: 100 },
      { cookie },
    );
    expect(res.statusCode).toBe(400);
    expect(res.json()).toMatchObject({ code: 'limit.unknown_key' });
  });

  it.each([
    ['negativo', -1],
    ['acima do máximo (600)', 601],
    ['fracionário', 12.5],
  ])('valor %s', async (_label, value) => {
    const res = await put(value);
    expect(res.statusCode).toBe(400);
    expect(res.json()).toMatchObject({ code: 'limit.out_of_range' });
    expect(await stored()).toEqual([]);
  });

  it.each([
    ['texto', '30'],
    ['nulo', null],
    ['ausente', undefined],
  ])('valor %s não é número', async (_label, value) => {
    expect((await put(value)).statusCode).toBe(400);
    expect(await stored()).toEqual([]);
  });

  it('campo a mais no corpo', async () => {
    expect((await put(30, { extra: true })).statusCode).toBe(400);
  });

  it('motivo vazio ou comprido demais', async () => {
    expect((await put(30, { reason: '   ' })).statusCode).toBe(400);
    expect((await put(30, { reason: 'x'.repeat(501) })).statusCode).toBe(400);
  });
});
