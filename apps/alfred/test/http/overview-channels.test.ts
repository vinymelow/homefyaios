/**
 * O bloco `channels` do Núcleo (`GET /api/overview`; G-90; IMPLEMENTATION.md §13.1): a saúde do WhatsApp e o estado da voz, lidos do
 * banco. Postgres 17 de verdade e o app inteiro.
 *
 *   INV-011 sem o teto de minutos, a voz diz `needs_cap`; com o dia gasto, `cap_reached`;
 *   INV-010 o gasto do dia é do relógio do dono, e as chamadas abertas contam pelo prazo inteiro;
 *   a saúde do WhatsApp é a dos avisos `health.degraded` e `health.recovered` (o Núcleo não inventa outro critério).
 */
import { uuidv7 } from '@homefy/core';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { readChannelsOverview } from '../../src/channels/overview';
import { emitDynamic } from '../../src/ledger/emit';
import { SoftwareAuthenticator } from '../auth/authenticator';
import { get, registerFirstPasskey } from '../auth/flows';
import { createTestApp, type TestApp } from './app';

const LIMITS = {
  ownerTimeZone: 'Europe/Lisbon',
  cardsPerDayMax: 5,
  quietHours: { from: '23:00', to: '08:00' },
  voiceIdleCloseSeconds: 30,
  voiceWakeWordDefault: false,
};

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

type Channels = {
  whatsapp: Record<string, unknown>;
  voice: Record<string, unknown>;
};
const channels = async (): Promise<Channels> =>
  (await get(t, '/api/overview', cookie)).json<{ channels: Channels }>().channels;
const setCap = (minutes: number) =>
  t.db.admin.query(
    `INSERT INTO limits (key, value, updated_by) VALUES ('voice.daily_minutes_cap', $1, 'operator')
     ON CONFLICT (key) DO UPDATE SET value = EXCLUDED.value`,
    [minutes],
  );
const health = (type: 'health.degraded' | 'health.recovered', component: string) =>
  emitDynamic(t.pool, {
    type,
    subject: { type: 'component', id: component },
    actor: 'system',
    payload: { component, detail: 'teste' },
  });
const seedCall = (options: { plannedSeconds: number; ended?: number }) =>
  t.db.admin.query(
    `INSERT INTO voice_calls (id, external_call_id, token_hash, prompt_hash, mode, created_at, expires_at, ended_at, ended_by, seconds, cost_usd_micros)
     VALUES ($1, $2, $3, 'p', 'fake',
             (date_trunc('day', now() AT TIME ZONE 'Europe/Lisbon') AT TIME ZONE 'Europe/Lisbon') + interval '1 second',
             (date_trunc('day', now() AT TIME ZONE 'Europe/Lisbon') AT TIME ZONE 'Europe/Lisbon') + interval '1 second' + make_interval(secs => $4),
             $5, $6, $7, $8)`,
    [
      uuidv7(),
      `seed-${uuidv7()}`,
      `hash-${uuidv7()}`,
      options.plannedSeconds,
      options.ended === undefined ? null : new Date(),
      options.ended === undefined ? null : 'client',
      options.ended ?? null,
      options.ended === undefined ? null : options.ended * 10,
    ],
  );

describe('o WhatsApp', () => {
  it('sem nenhuma mensagem: `idle`, tudo zerado', async () => {
    expect((await channels()).whatsapp).toEqual({
      state: 'idle',
      queued: 0,
      failedLast24h: 0,
      lastSentAt: null,
      lastReceivedAt: null,
      degraded: [],
      cardsToday: 0,
      cardsPerDayMax: 5,
      quietNow: expect.any(Boolean),
    });
  });

  it('com envio e entrada: `ok`, com a fila, as falhas das últimas 24 h e os últimos instantes', async () => {
    const insert = (direction: 'in' | 'out', n: number, extra = '') =>
      t.db.admin.query(
        `INSERT INTO messages (id, channel, direction, kind, status, external_id, body, parsed_command, dedupe_key)
         VALUES ($1, 'whatsapp', $2, $3, $4, $5, $6, $7::jsonb, $8)`,
        [
          uuidv7(),
          direction,
          direction === 'in' ? 'command' : 'reply',
          direction === 'in' ? 'received' : 'queued',
          direction === 'in' ? `in-${n}${extra}` : null,
          'texto',
          direction === 'in' ? '{"kind":"status"}' : null,
          direction === 'out' ? `k-${n}${extra}` : null,
        ],
      );
    await insert('in', 1);
    await insert('out', 1);
    await insert('out', 2);
    const [{ id: sentId }] = (
      await t.db.admin.query<{ id: string }>(`SELECT id FROM messages WHERE dedupe_key = 'k-1'`)
    ).rows as [{ id: string }];
    await t.db.admin.query(`UPDATE messages SET status = 'sending', attempts = 1 WHERE id = $1`, [
      sentId,
    ]);
    await t.db.admin.query(
      `UPDATE messages SET status = 'sent', external_id = 'wa-1', sent_at = now() WHERE id = $1`,
      [sentId],
    );
    const [{ id: failedId }] = (
      await t.db.admin.query<{ id: string }>(`SELECT id FROM messages WHERE dedupe_key = 'k-2'`)
    ).rows as [{ id: string }];
    await t.db.admin.query(`UPDATE messages SET status = 'sending', attempts = 1 WHERE id = $1`, [
      failedId,
    ]);
    await t.db.admin.query(`UPDATE messages SET status = 'failed', attempts = 5 WHERE id = $1`, [
      failedId,
    ]);
    await insert('out', 3); // continua na fila

    const whatsapp = (await channels()).whatsapp;
    expect(whatsapp).toMatchObject({ state: 'ok', queued: 1, failedLast24h: 1, degraded: [] });
    expect(whatsapp.lastSentAt).toEqual(expect.any(String));
    expect(whatsapp.lastReceivedAt).toEqual(expect.any(String));
  });

  it('um componente do canal em alerta vira `degraded`, e some quando ele se recupera', async () => {
    await health('health.degraded', 'evolution');
    expect((await channels()).whatsapp).toMatchObject({
      state: 'degraded',
      degraded: ['evolution'],
    });
    await health('health.degraded', 'evolution-webhook');
    expect((await channels()).whatsapp.degraded).toEqual(['evolution', 'evolution-webhook']);
    await health('health.recovered', 'evolution');
    await health('health.recovered', 'evolution-webhook');
    expect((await channels()).whatsapp).toMatchObject({ state: 'idle', degraded: [] });
  });

  it('componentes que não são do canal (Shopify, banco) não entram na saúde do WhatsApp', async () => {
    await health('health.degraded', 'shopify');
    await health('health.degraded', 'database');
    expect((await channels()).whatsapp).toMatchObject({ state: 'idle', degraded: [] });
  });
});

describe('a cota de cartões e o horário silencioso (G-79)', () => {
  it('os cartões normais de hoje (programados ou enviados) contam contra a cota; o crítico e o de outro dia não', async () => {
    const card = (n: number, severity: 'normal' | 'critical', createdAt: string) =>
      t.db.admin.query(
        `INSERT INTO messages (id, channel, direction, kind, status, severity, body, dedupe_key, created_at)
         VALUES ($1, 'whatsapp', 'out', 'card', 'queued', $2, 'DECISÃO', $3, $4::timestamptz)`,
        [uuidv7(), severity, `c-${n}`, createdAt],
      );
    const todayNoon = (
      await t.db.admin.query<{ at: string }>(
        `SELECT ((date_trunc('day', now() AT TIME ZONE 'Europe/Lisbon') AT TIME ZONE 'Europe/Lisbon') + interval '1 second')::text AS at`,
      )
    ).rows[0]?.at as string;
    await card(1, 'normal', todayNoon);
    await card(2, 'normal', todayNoon);
    await card(3, 'critical', todayNoon);
    await card(4, 'normal', new Date(Date.now() - 30 * 3_600_000).toISOString());

    expect((await channels()).whatsapp).toMatchObject({ cardsToday: 2, cardsPerDayMax: 5 });
  });

  it('o silêncio vale dentro de 23:00 a 08:00 do dono, e some quando está desligado (só em desenvolvimento)', async () => {
    const at = (iso: string, off = false) =>
      readChannelsOverview(t.pool, {
        voice: { mode: 'fake' },
        limits: LIMITS,
        quietHoursOff: off,
        now: new Date(iso),
      });
    expect((await at('2026-10-16T02:00:00Z')).whatsapp.quietNow).toBe(true); // 03:00 em Lisboa
    expect((await at('2026-10-16T22:30:00Z')).whatsapp.quietNow).toBe(true); // 23:30
    expect((await at('2026-10-16T07:00:00Z')).whatsapp.quietNow).toBe(false); // 08:00
    expect((await at('2026-10-16T13:00:00Z')).whatsapp.quietNow).toBe(false); // 14:00
    expect((await at('2026-10-16T02:00:00Z', true)).whatsapp.quietNow).toBe(false);
  });
});

describe('a voz', () => {
  it('sem o teto de minutos: `needs_cap` (INV-011), no modo falso do ambiente de teste', async () => {
    expect((await channels()).voice).toEqual({
      state: 'needs_cap',
      mode: 'fake',
      capMinutes: null,
      usedSeconds: 0,
      remainingSeconds: null,
      openCall: null,
      idleCloseSeconds: 30,
      wakeWordDefault: false,
    });
  });

  it('com o teto e o dia livre: `ready`, com o que sobra', async () => {
    await setCap(30);
    expect((await channels()).voice).toMatchObject({
      state: 'ready',
      capMinutes: 30,
      usedSeconds: 0,
      remainingSeconds: 1800,
    });
  });

  it('o gasto do dia soma a chamada encerrada pelo que durou e a aberta pelo prazo inteiro', async () => {
    await setCap(30);
    await seedCall({ plannedSeconds: 600, ended: 120 });
    await seedCall({ plannedSeconds: 300 });
    const voice = (await channels()).voice;
    expect(voice).toMatchObject({ usedSeconds: 420, remainingSeconds: 1380, state: 'ready' });
  });

  it('o dia gasto: `cap_reached`; o teto zero também', async () => {
    await setCap(10);
    await seedCall({ plannedSeconds: 600, ended: 590 });
    expect((await channels()).voice).toMatchObject({ state: 'cap_reached', remainingSeconds: 10 });
    await setCap(0);
    expect((await channels()).voice).toMatchObject({ state: 'cap_reached', capMinutes: 0 });
  });

  it('a chamada aberta (ainda no prazo) aparece para o Jarvis encerrar a que a aba anterior deixou', async () => {
    await setCap(60);
    await t.db.admin.query(
      `INSERT INTO voice_calls (id, external_call_id, token_hash, prompt_hash, mode, expires_at)
       VALUES ($1, 'open-1', 'hash-open-1', 'p', 'fake', now() + interval '5 minutes')`,
      ['01990000-0000-7000-8000-000000000001'],
    );
    const voice = (await channels()).voice;
    expect(voice.openCall).toMatchObject({ callId: '01990000-0000-7000-8000-000000000001' });
  });

  it('com a voz desligada no ambiente (sem chave): `off`, sem modo', async () => {
    const block = await readChannelsOverview(t.pool, {
      voice: { mode: 'off' },
      limits: LIMITS,
      now: new Date(),
    });
    expect(block.voice).toMatchObject({ state: 'off', mode: null });
    await setCap(30);
    const withCap = await readChannelsOverview(t.pool, {
      voice: { mode: 'off' },
      limits: LIMITS,
      now: new Date(),
    });
    expect(withCap.voice.state).toBe('off'); // o teto não liga o que o ambiente não tem
  });
});
