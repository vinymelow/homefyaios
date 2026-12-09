/**
 * A sessão de voz (T-408; ADR-040 pontos 1, 2 e 5; G-86 a G-89): Postgres 17 de verdade, o app inteiro (`buildServer`) e a Ultravox
 * falsa em processo.
 *
 *   INV-026 a chamada nasce no servidor, para o dono autenticado, e só com o teto diário de minutos definido; o token é um por
 *           chamada e o banco guarda só o HMAC dele; a chave da Ultravox nunca vai ao navegador;
 *   INV-011 sem teto não há voz; com o teto do dia usado, também não; a chamada nunca dura mais do que o que sobra do dia;
 *   INV-009 `voice.session.started` e `voice.session.ended` no Ledger;
 *   INV-010 o custo estimado é inteiro em micro-dólares e o dia é o do relógio do dono;
 *   INV-016 sessão, CSRF e Idempotency-Key nas rotas do Jarvis.
 */
import { uuidv7 } from '@homefy/core';
import { withTransaction } from '@homefy/db';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { buildVoicePrompt } from '../../src/channels/voice/prompt';
import {
  endExpiredVoiceCalls,
  endVoiceCall,
  hashVoiceToken,
  usedVoiceSeconds,
  VoiceSweeper,
} from '../../src/channels/voice/session';
import { FakeUltravox } from '../../src/connectors/ultravox/fake';
import { SoftwareAuthenticator } from '../auth/authenticator';
import { apiPost, JARVIS_HEADERS, registerFirstPasskey } from '../auth/flows';
import { createTestApp, type TestApp } from '../http/app';

let t: TestApp;
let fake: FakeUltravox;
let cookie: string;

async function start(extra: Parameters<typeof createTestApp>[0] = {}): Promise<void> {
  fake = new FakeUltravox();
  t = await createTestApp({ ...extra, extra: { ultravox: fake, ...extra.extra } });
  const phone = new SoftwareAuthenticator({
    rpId: t.config.webauthn.rpId,
    origin: t.config.jarvisOrigin,
  });
  cookie = (await registerFirstPasskey(t, phone)).cookie;
}
beforeEach(async () => {
  await start();
});
afterEach(async () => {
  await t.close();
});

const rows = async <R extends object = Record<string, unknown>>(
  sql: string,
  params: unknown[] = [],
) => (await t.db.admin.query<R>(sql, params)).rows;
const setCap = (minutes: number) =>
  t.db.admin.query(
    `INSERT INTO limits (key, value, updated_by) VALUES ('voice.daily_minutes_cap', $1, 'operator')
     ON CONFLICT (key) DO UPDATE SET value = EXCLUDED.value`,
    [minutes],
  );
const create = (key?: string) =>
  apiPost(t, '/api/voice/session', {}, { cookie, ...(key === undefined ? {} : { key }) });
const end = (callId: string) => apiPost(t, `/api/voice/session/${callId}/end`, {}, { cookie });

interface SessionBody {
  callId: string;
  joinUrl: string;
  expiresAt: string;
  mode: string;
}
interface CallRow {
  id: string;
  external_call_id: string;
  token_hash: string;
  prompt_hash: string;
  mode: string;
  ended_at: Date | null;
  ended_by: string | null;
  seconds: number | null;
  cost_usd_micros: string | null;
  planned: number;
}
const callRow = async (callId: string): Promise<CallRow> =>
  (
    await rows<CallRow>(
      `SELECT id, external_call_id, token_hash, prompt_hash, mode, ended_at, ended_by, seconds,
              cost_usd_micros::text AS cost_usd_micros,
              extract(epoch FROM expires_at - created_at)::int AS planned
         FROM voice_calls WHERE id = $1`,
      [callId],
    )
  )[0] as CallRow;
const tokenOf = (externalId: string): string => {
  const first = fake.calls.get(externalId)?.request.selectedTools[0];
  if (!first || !('authTokens' in first)) throw new Error('a chamada falsa não tem token');
  return first.authTokens.voiceToken as string;
};

/** Semeia uma chamada (aberta ou encerrada) com datas explícitas: o teste fala do tempo sem esperar nada. */
async function seedCall(options: {
  createdAt: string;
  plannedSeconds: number;
  ended?: { by: 'client' | 'expired'; seconds: number };
}): Promise<string> {
  const id = uuidv7();
  await t.db.admin.query(
    `INSERT INTO voice_calls
       (id, external_call_id, token_hash, prompt_hash, mode, created_at, expires_at, ended_at, ended_by, seconds, cost_usd_micros)
     VALUES ($1, $2, $3, 'p', 'fake', $4::timestamptz, $4::timestamptz + make_interval(secs => $5),
             $6, $7, $8, $9)`,
    [
      id,
      `seed-${id}`,
      `hash-${id}`,
      options.createdAt,
      options.plannedSeconds,
      options.ended ? new Date(options.createdAt) : null,
      options.ended?.by ?? null,
      options.ended?.seconds ?? null,
      options.ended ? options.ended.seconds * 10 : null,
    ],
  );
  return id;
}

/** O instante de hoje, no relógio do dono, `offset` segundos depois da meia-noite (Lisboa). */
const todayAt = async (offsetSeconds: number): Promise<string> =>
  (
    await rows<{ at: string }>(
      `SELECT ((date_trunc('day', now() AT TIME ZONE 'Europe/Lisbon') AT TIME ZONE 'Europe/Lisbon')
               + make_interval(secs => $1))::text AS at`,
      [offsetSeconds],
    )
  )[0]?.at as string;

describe('criar a sessão', () => {
  it('sem sessão do dono: 401, e a Ultravox nem é chamada', async () => {
    const res = await apiPost(t, '/api/voice/session', {});
    expect(res.statusCode).toBe(401);
    expect(fake.calls.size).toBe(0);
  });

  it('sem CSRF (sem Origin ou X-Jarvis): 403', async () => {
    await setCap(30);
    const res = await t.app.inject({
      method: 'POST',
      url: '/api/voice/session',
      headers: {
        cookie: `hfy_session=${cookie}`,
        'content-type': 'application/json',
        'idempotency-key': 'forjado-0001',
      },
      payload: '{}',
    });
    expect(res.statusCode).toBe(403);
    expect(fake.calls.size).toBe(0);
  });

  it('INV-011 · sem o teto de minutos definido não há voz (409 `voice.cap_missing`), e a Ultravox nem é chamada', async () => {
    const res = await create();
    expect(res.statusCode).toBe(409);
    expect(res.json()).toMatchObject({ code: 'voice.cap_missing' });
    expect(res.json<{ detail: string }>().detail).toMatch(/teto diário de minutos de voz/);
    expect(fake.calls.size).toBe(0);
    expect(await rows('SELECT 1 FROM voice_calls')).toHaveLength(0);
  });

  it('com a voz desligada no ambiente (sem chave da Ultravox): 409 `voice.not_configured`', async () => {
    await t.close();
    await start({ extra: { ultravox: null } });
    await setCap(30);
    const res = await create();
    expect(res.statusCode).toBe(409);
    expect(res.json()).toMatchObject({ code: 'voice.not_configured' });
  });

  it('com o teto definido: 201 com o endereço de entrada, o prazo e o modo; o navegador não recebe mais nada', async () => {
    await setCap(30);
    const before = Date.now();
    const res = await create();

    expect(res.statusCode).toBe(201);
    const body = res.json<SessionBody>();
    expect(Object.keys(body).sort()).toEqual(['callId', 'expiresAt', 'joinUrl', 'mode']);
    expect(body.mode).toBe('fake');
    expect(body.joinUrl).toMatch(/^fake:fake-call-/);
    const seconds = (new Date(body.expiresAt).getTime() - before) / 1000;
    expect(seconds).toBeGreaterThan(595);
    expect(seconds).toBeLessThan(605); // VOICE_MAX_CALL_SECONDS = 600
  });

  it('grava a chamada com o id da Ultravox, o hash do prompt e o modo, e o `voice.session.started` no Ledger', async () => {
    await setCap(30);
    const body = (await create()).json<SessionBody>();
    const call = await callRow(body.callId);

    expect(call).toMatchObject({
      mode: 'fake',
      ended_at: null,
      ended_by: null,
      seconds: null,
      prompt_hash: buildVoicePrompt().hash,
      planned: 600,
    });
    expect(fake.calls.has(call.external_call_id)).toBe(true);
    const events = await rows<{
      actor: string;
      subject_id: string;
      payload: Record<string, unknown>;
    }>(`SELECT actor, subject_id, payload FROM events WHERE type = 'voice.session.started'`);
    expect(events).toHaveLength(1);
    expect(events[0]).toMatchObject({
      actor: 'operator',
      subject_id: body.callId,
      payload: { callId: body.callId, externalCallId: call.external_call_id, mode: 'fake' },
    });
  });

  it('o corpo que vai à Ultravox: prompt da voz, duração, as onze ferramentas de servidor no endereço público e as duas de cliente', async () => {
    await setCap(30);
    const { callId } = (await create()).json<SessionBody>();
    const sent = fake.calls.get((await callRow(callId)).external_call_id)?.request;

    expect(sent?.systemPrompt).toBe(buildVoicePrompt().text);
    expect(sent?.maxDuration).toBe('600s');
    expect(sent?.languageHint).toBe('pt-BR');
    const names = sent?.selectedTools.map((tool) => tool.temporaryTool.modelToolName);
    expect(names).toEqual([
      'get_status',
      'list_pending_decisions',
      'explain',
      'decide',
      'engage_killswitch',
      'submit_product',
      'report_failure',
      'request_creatives',
      'request_ad_plan',
      'department_metrics',
      'undo_last',
      'store_catalog',
      'store_numbers',
      'show_card',
      'show_department',
    ]);
    for (const tool of sent?.selectedTools ?? []) {
      if ('http' in tool.temporaryTool) {
        expect(tool.temporaryTool.http.baseUrlPattern).toBe(
          `${t.config.publicUrl}/voice/tools/${tool.temporaryTool.modelToolName}`,
        );
      } else expect(['show_card', 'show_department']).toContain(tool.temporaryTool.modelToolName);
    }
    // A chamada do botão não fecha sozinha por silêncio (o dono fica mudo enquanto lê).
    expect(sent?.inactivityMessages).toBeUndefined();
  });

  it('M12 (ADR-054 ponto 3) · a chamada aberta pela palavra de ativação: `voice.wake` no Ledger (modelo e pontuação, nunca áudio) e fecho por silêncio na Ultravox', async () => {
    await setCap(30);
    const res = await apiPost(
      t,
      '/api/voice/session',
      { wake: { model: 'hey_jarvis_v0.1', score: 0.93 } },
      { cookie },
    );
    expect(res.statusCode).toBe(201);
    const { callId } = res.json<SessionBody>();
    const sent = fake.calls.get((await callRow(callId)).external_call_id)?.request;
    expect(sent?.inactivityMessages).toEqual([
      { duration: '30s', message: expect.any(String), endBehavior: 'END_BEHAVIOR_HANG_UP_SOFT' },
    ]);
    const events = await t.db.admin.query<{ type: string; payload: Record<string, unknown> }>(
      `SELECT type, payload FROM events WHERE subject_type = 'voice_call' AND subject_id = $1 ORDER BY seq`,
      [callId],
    );
    expect(events.rows.map((e) => e.type)).toEqual(['voice.session.started', 'voice.wake']);
    expect(events.rows[1]?.payload).toEqual({ callId, model: 'hey_jarvis_v0.1', score: 0.93 });
    // O pedido com campo a mais ou pontuação fora de 0 a 1 é recusado antes de qualquer chamada.
    const before = fake.calls.size;
    expect(
      (await apiPost(t, '/api/voice/session', { wake: { model: 'x', score: 2 } }, { cookie }))
        .statusCode,
    ).toBe(400);
    expect(fake.calls.size).toBe(before);
  });

  it('INV-026 · o token: 32 bytes aleatórios, só o HMAC no banco, nunca na resposta, no Ledger nem no log', async () => {
    await setCap(30);
    const res = await create();
    const { callId } = res.json<SessionBody>();
    const call = await callRow(callId);
    const token = tokenOf(call.external_call_id);

    expect(token).toMatch(/^[A-Za-z0-9_-]{43}$/);
    expect(call.token_hash).toBe(hashVoiceToken(t.config.sessionSecret, token));
    expect(call.token_hash).toMatch(/^[0-9a-f]{64}$/);
    expect(call.token_hash).not.toContain(token);
    expect(res.body).not.toContain(token);
    const everything = JSON.stringify([
      ...(await rows('SELECT * FROM voice_calls')),
      ...(await rows('SELECT payload FROM events')),
    ]);
    expect(everything).not.toContain(token);
    expect(t.log.text()).not.toContain(token);
    // todas as ferramentas de servidor da chamada levam o MESMO token; duas chamadas, tokens diferentes
    await end(callId);
    const second = (await create()).json<SessionBody>();
    expect(tokenOf((await callRow(second.callId)).external_call_id)).not.toBe(token);
  });

  it('a mesma Idempotency-Key não cria duas chamadas (criar duas vezes custaria duas vezes)', async () => {
    await setCap(30);
    const key = 'sessao-repetida-0001';
    const first = await create(key);
    const again = await create(key);

    expect(again.headers['idempotency-replayed']).toBe('true');
    expect(again.json<SessionBody>().callId).toBe(first.json<SessionBody>().callId);
    expect(fake.calls.size).toBe(1);
    expect(await rows('SELECT 1 FROM voice_calls')).toHaveLength(1);
  });

  it('a Ultravox fora do ar: 502, nada gravado (sem chamada, sem evento) e dá para tentar de novo', async () => {
    await setCap(30);
    fake.injectFault({ kind: 'http', status: 503 });
    const res = await create();

    expect(res.statusCode).toBe(502);
    expect(res.json()).toMatchObject({ code: 'ultravox.unavailable' });
    expect(await rows('SELECT 1 FROM voice_calls')).toHaveLength(0);
    expect(await rows(`SELECT 1 FROM events WHERE type = 'voice.session.started'`)).toHaveLength(0);
    expect((await create()).statusCode).toBe(201);
  });

  it('a chave recusada pela Ultravox também é 502 e não vaza o corpo da resposta', async () => {
    await setCap(30);
    fake.injectFault({ kind: 'http', status: 401 });
    const res = await create();
    expect(res.statusCode).toBe(502);
    expect(res.json()).toMatchObject({ code: 'ultravox.unauthorized' });
  });
});

describe('o teto diário de minutos (INV-011, G-88)', () => {
  it('a chamada dura no máximo o que sobra do dia: teto de 5 min dá uma chamada de 300 s', async () => {
    await setCap(5);
    const { callId } = (await create()).json<SessionBody>();
    expect((await callRow(callId)).planned).toBe(300);
    expect(fake.calls.get((await callRow(callId)).external_call_id)?.request.maxDuration).toBe(
      '300s',
    );
  });

  it('teto zero desliga a voz: 409 `voice.cap_reached`', async () => {
    await setCap(0);
    const res = await create();
    expect(res.statusCode).toBe(409);
    expect(res.json()).toMatchObject({ code: 'voice.cap_reached' });
    expect(fake.calls.size).toBe(0);
  });

  it('a chamada ainda aberta conta pelo prazo INTEIRO: com 10 min de teto, uma chamada de 10 min fecha o dia', async () => {
    await setCap(10);
    expect((await create()).statusCode).toBe(201); // 600 s planejados, abertos
    const second = await create();
    expect(second.statusCode).toBe(409);
    expect(second.json()).toMatchObject({ code: 'voice.cap_reached' });
    expect(fake.calls.size).toBe(1);
  });

  it('encerrar pelo navegador devolve ao dia o que não foi usado: a próxima chamada só leva o que sobrou', async () => {
    await setCap(10);
    const { callId } = (await create()).json<SessionBody>();
    await end(callId); // durou ~0 s
    const next = await create();
    expect(next.statusCode).toBe(201);
    // 600 s de teto menos os poucos segundos gastos: continua perto de 600 e nunca passa dele
    const planned = (await callRow(next.json<SessionBody>().callId)).planned;
    expect(planned).toBeGreaterThan(590);
    expect(planned).toBeLessThanOrEqual(600);
  });

  it('o gasto é do dia do dono: a chamada de ontem (Lisboa) não conta, a de hoje conta', async () => {
    await setCap(10);
    await seedCall({
      createdAt: await todayAt(-3600),
      plannedSeconds: 600,
      ended: { by: 'client', seconds: 540 },
    });
    expect((await create()).statusCode).toBe(201); // ontem não conta

    await t.db.admin.query('DELETE FROM voice_calls WHERE external_call_id NOT LIKE $1', [
      'seed-%',
    ]);
    await seedCall({
      createdAt: await todayAt(1),
      plannedSeconds: 600,
      ended: { by: 'client', seconds: 590 },
    });
    const next = await create(); // sobram 10 s: abaixo do mínimo de 30 s
    expect(next.statusCode).toBe(409);
    expect(next.json()).toMatchObject({ code: 'voice.cap_reached' });
  });

  it('usedVoiceSeconds soma o encerrado pelo que durou e o aberto pelo prazo inteiro', async () => {
    await seedCall({
      createdAt: await todayAt(10),
      plannedSeconds: 600,
      ended: { by: 'client', seconds: 120 },
    });
    await seedCall({ createdAt: await todayAt(20), plannedSeconds: 300 });
    expect(await usedVoiceSeconds(t.pool, 'Europe/Lisbon', new Date())).toBe(420);
  });

  it('o teto pode ser mudado pelo dono: subir o teto libera a voz de novo no mesmo dia', async () => {
    await setCap(1);
    expect((await create()).statusCode).toBe(201); // 60 s
    expect((await create()).statusCode).toBe(409); // dia fechado
    await setCap(2);
    expect((await create()).statusCode).toBe(201); // sobraram 60 s
  });
});

describe('encerrar a chamada', () => {
  it('grava o fim, os segundos, o custo estimado (inteiro, em micro-dólares), o `cost_ledger` e o evento, de uma vez', async () => {
    await setCap(30);
    const { callId } = (await create()).json<SessionBody>();

    const res = await end(callId);

    expect(res.statusCode).toBe(200);
    const body = res.json<{
      seconds: number;
      costUsdMicros: number;
      endedBy: string;
      alreadyEnded: boolean;
    }>();
    expect(body).toMatchObject({ endedBy: 'client', alreadyEnded: false });
    expect(Number.isInteger(body.costUsdMicros)).toBe(true);
    expect(body.costUsdMicros).toBe(Math.ceil((body.seconds * 50_000) / 60));
    const call = await callRow(callId);
    expect(call).toMatchObject({ ended_by: 'client', seconds: body.seconds });
    expect(call.ended_at).not.toBeNull();
    expect(Number(call.cost_usd_micros)).toBe(body.costUsdMicros);

    const ledger = await rows<{
      provider: string;
      kind: string;
      units: string;
      cost_usd_micros: string;
      ref_type: string;
      ref_id: string;
    }>(
      `SELECT provider, kind, units::text, cost_usd_micros::text, ref_type, ref_id FROM cost_ledger WHERE ref_id = $1`,
      [callId],
    );
    expect(ledger).toEqual([
      {
        provider: 'ultravox',
        kind: 'voice',
        units: String(body.seconds),
        cost_usd_micros: String(body.costUsdMicros),
        ref_type: 'voice_call',
        ref_id: callId,
      },
    ]);
    const events = await rows<{ actor: string; payload: unknown }>(
      `SELECT actor, payload FROM events WHERE type = 'voice.session.ended'`,
    );
    expect(events).toEqual([
      {
        actor: 'operator',
        payload: {
          callId,
          seconds: body.seconds,
          costUsdMicros: body.costUsdMicros,
          endedBy: 'client',
        },
      },
    ]);
  });

  it('encerrar de novo devolve o que já foi gravado, sem segundo custo nem segundo evento', async () => {
    await setCap(30);
    const { callId } = (await create()).json<SessionBody>();
    const first = (await end(callId)).json<{ seconds: number; costUsdMicros: number }>();
    const again = (await end(callId)).json<{
      seconds: number;
      costUsdMicros: number;
      alreadyEnded: boolean;
    }>();

    expect(again).toMatchObject({
      seconds: first.seconds,
      costUsdMicros: first.costUsdMicros,
      alreadyEnded: true,
    });
    expect(await rows('SELECT 1 FROM cost_ledger WHERE ref_id = $1', [callId])).toHaveLength(1);
    expect(await rows(`SELECT 1 FROM events WHERE type = 'voice.session.ended'`)).toHaveLength(1);
  });

  it('a chamada desconhecida (ou um id que nem é UUID) é 404; sem sessão, 401', async () => {
    expect((await end(uuidv7())).statusCode).toBe(404);
    expect((await end('nao-e-uuid')).statusCode).toBe(404);
    expect((await apiPost(t, `/api/voice/session/${uuidv7()}/end`, {})).statusCode).toBe(401);
  });

  it('depois de encerrada, o token deixa de abrir as ferramentas (e a chamada não aceita mais fala)', async () => {
    await setCap(30);
    const { callId } = (await create()).json<SessionBody>();
    const token = tokenOf((await callRow(callId)).external_call_id);
    const tool = () =>
      t.app.inject({
        method: 'POST',
        url: '/voice/tools/get_status',
        headers: { 'content-type': 'application/json', 'x-voice-token': token },
        payload: '{}',
      });
    expect((await tool()).statusCode).toBe(200);
    await end(callId);
    expect((await tool()).statusCode).toBe(401);
    const heard = await apiPost(
      t,
      `/api/voice/session/${callId}/heard`,
      { utterance: 'confirmo 1' },
      { cookie },
    );
    expect(heard.statusCode).toBe(404);
  });

  it('INV-010 · o custo é inteiro: o arredondamento é sempre para cima, ao micro-dólar', async () => {
    // 37 s a 50000 micro-dólares por minuto = 30833,33… → 30834
    const id = await seedCall({ createdAt: await todayAt(5), plannedSeconds: 37 });
    const out = await withTransaction(t.pool, (tx) =>
      endVoiceCall({ voice: t.config.voice }, tx, id, 'expired'),
    );
    expect(out).toMatchObject({ seconds: 37, costUsdMicros: 30_834, endedBy: 'expired' });
  });
});

describe('a varredura das chamadas vencidas (ADR-040 ponto 5)', () => {
  it('encerra a que passou do prazo sem aviso do navegador, contando o prazo INTEIRO, como o sistema', async () => {
    const id = await seedCall({ createdAt: await todayAt(-1200), plannedSeconds: 600 });
    const ended = await endExpiredVoiceCalls({ pool: t.pool, voice: t.config.voice });

    expect(ended).toBe(1);
    const call = await callRow(id);
    expect(call).toMatchObject({ ended_by: 'expired', seconds: 600 });
    expect(Number(call.cost_usd_micros)).toBe(500_000); // 600 s × 50000 / 60
    const events = await rows<{ actor: string; payload: { endedBy: string; seconds: number } }>(
      `SELECT actor, payload FROM events WHERE type = 'voice.session.ended' AND subject_id = $1`,
      [id],
    );
    expect(events).toEqual([
      {
        actor: 'system',
        payload: { callId: id, seconds: 600, costUsdMicros: 500_000, endedBy: 'expired' },
      },
    ]);
    expect(await rows('SELECT 1 FROM cost_ledger WHERE ref_id = $1', [id])).toHaveLength(1);
  });

  it('varrer de novo não faz nada; a chamada ainda aberta (no prazo) não é tocada', async () => {
    await seedCall({ createdAt: await todayAt(-1200), plannedSeconds: 600 });
    const open = await seedCall({ createdAt: await todayAt(60), plannedSeconds: 86_400 });

    expect(await endExpiredVoiceCalls({ pool: t.pool, voice: t.config.voice })).toBe(1);
    expect(await endExpiredVoiceCalls({ pool: t.pool, voice: t.config.voice })).toBe(0);
    expect((await callRow(open)).ended_at).toBeNull();
  });

  it('o temporizador varre sozinho e para limpo', async () => {
    const id = await seedCall({ createdAt: await todayAt(-1200), plannedSeconds: 600 });
    const sweeper = new VoiceSweeper({
      deps: { pool: t.pool, voice: t.config.voice },
      intervalMs: 50,
    });
    sweeper.start();
    try {
      for (let i = 0; i < 100 && (await callRow(id)).ended_at === null; i += 1) {
        await new Promise((resolve) => setTimeout(resolve, 50));
      }
      expect((await callRow(id)).ended_by).toBe('expired');
    } finally {
      await sweeper.stop();
    }
  });

  it('duas varreduras ao mesmo tempo encerram a chamada uma vez só (um evento, um custo)', async () => {
    const id = await seedCall({ createdAt: await todayAt(-1200), plannedSeconds: 600 });
    await Promise.all([
      endExpiredVoiceCalls({ pool: t.pool, voice: t.config.voice }),
      endExpiredVoiceCalls({ pool: t.pool, voice: t.config.voice }),
    ]);
    expect(
      await rows(`SELECT 1 FROM events WHERE type = 'voice.session.ended' AND subject_id = $1`, [
        id,
      ]),
    ).toHaveLength(1);
    expect(await rows('SELECT 1 FROM cost_ledger WHERE ref_id = $1', [id])).toHaveLength(1);
  });
});

describe('o dono relata a fala (rota do Jarvis; só o resultado, nunca o texto)', () => {
  it('exige a sessão do dono (401) e a chamada aberta (404)', async () => {
    expect(
      (await apiPost(t, `/api/voice/session/${uuidv7()}/heard`, { utterance: 'oi' })).statusCode,
    ).toBe(401);
    const res = await apiPost(
      t,
      `/api/voice/session/${uuidv7()}/heard`,
      { utterance: 'oi' },
      { cookie },
    );
    expect(res.statusCode).toBe(404);
    expect(res.json()).toMatchObject({ code: 'voice.call_not_found' });
  });

  it('a fala que não é de nenhuma confirmação pendente: `matched: false`, nada é gravado e o texto não vai a lugar nenhum', async () => {
    await setCap(30);
    const { callId } = (await create()).json<SessionBody>();
    const spoken = 'frase-privada-do-dono-que-nao-pode-ser-guardada';
    const res = await apiPost(
      t,
      `/api/voice/session/${callId}/heard`,
      { utterance: spoken },
      { cookie },
    );

    expect(res.statusCode).toBe(200);
    expect(res.json()).toEqual({ matched: false, untrusted: false });
    expect(t.log.text()).not.toContain(spoken);
    const stored = JSON.stringify([
      ...(await rows('SELECT * FROM voice_confirmations')),
      ...(await rows('SELECT payload FROM events')),
      ...(await rows('SELECT body FROM api_idempotency')),
    ]);
    expect(stored).not.toContain(spoken);
  });

  it('a fala vazia, comprida demais ou com campo a mais: 400', async () => {
    await setCap(30);
    const { callId } = (await create()).json<SessionBody>();
    for (const body of [
      { utterance: '' },
      { utterance: 'x'.repeat(501) },
      { utterance: 'oi', extra: 1 },
      {},
    ]) {
      const res = await apiPost(t, `/api/voice/session/${callId}/heard`, body, { cookie });
      expect(res.statusCode, JSON.stringify(body)).toBe(400);
    }
  });
});

describe('a rota não existe para quem não é o Jarvis', () => {
  it('as rotas da voz não aceitam o token da chamada como sessão (e vice-versa)', async () => {
    await setCap(30);
    const { callId } = (await create()).json<SessionBody>();
    const token = tokenOf((await callRow(callId)).external_call_id);
    const res = await t.app.inject({
      method: 'POST',
      url: `/api/voice/session/${callId}/end`,
      headers: {
        ...JARVIS_HEADERS,
        'x-voice-token': token,
        'idempotency-key': 'token-como-sessao-1',
      },
      payload: '{}',
    });
    expect(res.statusCode).toBe(401);
    expect((await callRow(callId)).ended_at).toBeNull();
  });
});
