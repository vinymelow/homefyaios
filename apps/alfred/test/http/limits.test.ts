/**
 * `GET /api/limits` e `PUT /api/limits/:key` (IMPLEMENTATION.md §11.2; ADR-040, ADR-041; G-94, G-115) — o dono vê e define os tetos
 * (o diário de minutos de voz e os três de IA e vídeo).
 *
 *   INV-011 a tabela `limits` sai vazia: o teto só existe depois que o dono o define, e só com a lista fechada de chaves;
 *   INV-009 cada mudança grava `limit.changed` com o valor de antes e o de depois, na mesma transação do valor;
 *   INV-016 exige a sessão, o CSRF e a passkey recente (mexer num teto é decisão sobre dinheiro);
 *   INV-026 é por esta rota que o dono define o teto diário de minutos de voz, sem o qual não há sessão de voz.
 */
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { SoftwareAuthenticator } from '../auth/authenticator';
import { LimitsResponse, LIMIT_KEYS } from '@homefy/contracts';
import { apiPut, get, registerFirstPasskey } from '../auth/flows';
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
    const res = await apiPut(t, '/api/limits/ads.unknown_cap_cents', { value: 100 }, { cookie });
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

describe('GET /api/limits: os tetos como a tela dos tetos os mostra (M5, ADR-041 ponto 13; G-115)', () => {
  const REFERENCES = { 'ai.daily_cap_cents': 4000, 'ai.video_max_cents': 600 } as const;
  let withReferences: TestApp;
  beforeEach(async () => {
    withReferences = await createTestApp({
      db: t.db,
      extra: { limitReferences: REFERENCES },
    });
  });
  afterEach(async () => {
    await withReferences.close();
  });

  const list = async () => {
    const res = await get(withReferences, '/api/limits', cookie);
    expect(res.statusCode, res.body).toBe(200);
    return LimitsResponse.parse(res.json());
  };

  it('exige a sessão, mas não a passkey recente (só leitura)', async () => {
    expect((await get(t, '/api/limits')).statusCode).toBe(401);
    await loseStrong();
    expect((await get(t, '/api/limits', cookie)).statusCode).toBe(200);
  });

  it('lista a lista fechada de chaves, em ordem, com a definição de cada uma', async () => {
    const { items } = await list();
    expect(items.map((item) => item.key)).toEqual(LIMIT_KEYS);
    expect(items.map((item) => item.key)).toEqual([
      'voice.daily_minutes_cap',
      'ai.video_max_cents',
      'ai.daily_cap_cents',
      'ai.cost_per_product_cap_micros',
      'ai.site.image_max_cents',
      'ai.site.daily_cap_cents',
      'ai.site.per_product_cap_cents',
      // M6 (ADR-047): tetos, economia e limiares dos anúncios, todos sem valor inicial (D-18)
      ...LIMIT_KEYS.filter((key) => key.startsWith('ads.')),
      // M12 (ADR-055 §6): a resposta pré-venda automática, sem valor inicial (nada automático)
      'retention.auto_reply_after_approved',
      // M13 (ADR-056): a validade do login Google do domínio do Jarvis (sem valor: vale o padrão de configuração)
      'access.gate_session_minutes',
    ]);
    expect(items.find((item) => item.key === 'ai.video_max_cents')).toMatchObject({
      label: 'Teto por vídeo',
      unit: 'centavos de dólar por vídeo',
      min: 0,
      max: 10_000,
      integer: true,
    });
  });

  it('INV-011 · a tabela sai vazia: nenhum teto tem valor, e a referência do pacote NUNCA vira o valor', async () => {
    const { items } = await list();
    expect(items.every((item) => item.value === null && item.updatedAt === null)).toBe(true);
    // O número do pacote aparece só como referência a confirmar; o teto continua indefinido (e o que gasta, negado).
    const byKey = Object.fromEntries(items.map((item) => [item.key, item]));
    expect(byKey['ai.daily_cap_cents']).toMatchObject({ value: null, reference: 4000 });
    expect(byKey['ai.video_max_cents']).toMatchObject({ value: null, reference: 600 });
    expect(byKey['ai.cost_per_product_cap_micros']).toMatchObject({ value: null, reference: null });
    expect(byKey['voice.daily_minutes_cap']).toMatchObject({ value: null, reference: null });
  });

  it('depois de o dono definir: o valor e o instante; zero continua zero (desliga), não vira "indefinido"', async () => {
    expect((await put(45)).statusCode).toBe(200);
    expect(
      (await apiPut(t, '/api/limits/ai.video_max_cents', { value: 0 }, { cookie })).statusCode,
    ).toBe(200);
    const { items } = await list();
    const byKey = Object.fromEntries(items.map((item) => [item.key, item]));
    expect(byKey[KEY]).toMatchObject({ value: 45 });
    expect(byKey[KEY]?.updatedAt).toMatch(/^\d{4}-\d{2}-\d{2}T/);
    expect(byKey['ai.video_max_cents']).toMatchObject({ value: 0, reference: 600 });
    expect(byKey['ai.daily_cap_cents']).toMatchObject({ value: null });
  });

  it('sem os números do pacote, nenhuma referência', async () => {
    const bare = await createTestApp({ db: t.db, extra: { limitReferences: {} } });
    try {
      const res = await get(bare, '/api/limits', cookie);
      expect(LimitsResponse.parse(res.json()).items.every((item) => item.reference === null)).toBe(
        true,
      );
    } finally {
      await bare.close();
    }
  });
});
