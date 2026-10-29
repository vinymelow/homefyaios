/**
 * INV-017 — A rota de injeção de eventos de teste jamais existe em produção. Só é REGISTRADA com
 * `ALLOW_TEST_INJECTION=1` (e a configuração recusa a combinação em produção); mesmo ligada, exige sessão e CSRF e o
 * banco continua conferindo a identidade do emissor.
 */
import { EVENT_EXAMPLES } from '@homefy/contracts/event-examples';
import { InvariantError } from '@homefy/core';
import { afterEach, describe, expect, it } from 'vitest';
import { loadApiConfig } from '../../src/config';
import { SoftwareAuthenticator } from '../auth/authenticator';
import { apiPost, registerFirstPasskey } from '../auth/flows';
import type { BriefingTrigger } from '../../src/http/routes/test-events';
import { createTestApp, type TestApp, type TestAppOptions } from './app';

let t: TestApp;
let open = false;
afterEach(async () => {
  if (open) await t.close();
  open = false;
});

async function start(
  env: Record<string, string> = {},
  extra: TestAppOptions['extra'] = {},
): Promise<string> {
  t = await createTestApp({ env, extra });
  open = true;
  const phone = new SoftwareAuthenticator({
    rpId: t.config.webauthn.rpId,
    origin: t.config.jarvisOrigin,
  });
  return (await registerFirstPasskey(t, phone)).cookie;
}

const stageChanged = {
  type: 'product.stage.changed',
  subject: { type: 'product', id: 'p-1' },
  actor: 'system',
  payload: EVENT_EXAMPLES['product.stage.changed'],
};

describe('desligada (o padrão)', () => {
  it('a rota não existe: 404, mesmo com sessão e CSRF corretos', async () => {
    const cookie = await start();
    const res = await apiPost(t, '/api/test/events', stageChanged, { cookie });
    expect(res.statusCode).toBe(404);
    expect(res.json()).toMatchObject({ code: 'route.not_found' });
    expect(
      (await t.db.admin.query(`SELECT 1 FROM events WHERE type = 'product.stage.changed'`))
        .rowCount,
    ).toBe(0);
  });

  it('ALLOW_TEST_INJECTION=0 também mantém a rota fora', async () => {
    const cookie = await start({ ALLOW_TEST_INJECTION: '0' });
    expect((await apiPost(t, '/api/test/events', stageChanged, { cookie })).statusCode).toBe(404);
  });
});

describe('ligada (ALLOW_TEST_INJECTION=1, fora de produção)', () => {
  it('exige sessão', async () => {
    await start({ ALLOW_TEST_INJECTION: '1' });
    const res = await apiPost(t, '/api/test/events', stageChanged);
    expect(res.statusCode).toBe(401);
  });

  it('injeta o evento no Ledger e devolve id e seq', async () => {
    const cookie = await start({ ALLOW_TEST_INJECTION: '1' });

    const res = await apiPost(t, '/api/test/events', stageChanged, { cookie });

    expect(res.statusCode).toBe(201);
    const { id, seq, inserted } = res.json<{ id: string; seq: number; inserted: boolean }>();
    expect(inserted).toBe(true);
    const row = (
      await t.db.admin.query('SELECT id, type, actor, subject_id FROM events WHERE seq = $1', [seq])
    ).rows[0];
    expect(row).toMatchObject({
      id,
      type: 'product.stage.changed',
      actor: 'system',
      subject_id: 'p-1',
    });
    expect(t.log.text()).toContain('evento de teste injetado'); // fica registrado no log
  });

  it('o evento injetado chega no SSE como qualquer outro', async () => {
    const cookie = await start({ ALLOW_TEST_INJECTION: '1' });
    await t.app.listen({ port: 0, host: '127.0.0.1' });
    const { SseClient } = await import('./sse-client');
    const stream = await SseClient.connect(t, { cookie });
    try {
      const res = await apiPost(t, '/api/test/events', stageChanged, { cookie });
      const seq = res.json<{ seq: number }>().seq;
      await stream.waitFor('o evento injetado', (c) => c.seqs.includes(seq));
    } finally {
      stream.drop();
    }
  });

  it('a mesma Idempotency-Key não injeta duas vezes', async () => {
    const cookie = await start({ ALLOW_TEST_INJECTION: '1' });
    const key = 'injecao-repetida-0001';
    await apiPost(t, '/api/test/events', stageChanged, { cookie, key });
    const again = await apiPost(t, '/api/test/events', stageChanged, { cookie, key });
    expect(again.headers['idempotency-replayed']).toBe('true');
    expect(
      (await t.db.admin.query(`SELECT 1 FROM events WHERE type = 'product.stage.changed'`))
        .rowCount,
    ).toBe(1);
  });

  it('payload fora do schema do tipo: 400, nada gravado', async () => {
    const cookie = await start({ ALLOW_TEST_INJECTION: '1' });
    const res = await apiPost(
      t,
      '/api/test/events',
      { ...stageChanged, payload: { from: 'X' } },
      { cookie },
    );
    expect(res.statusCode).toBe(400);
    expect(
      (await t.db.admin.query(`SELECT 1 FROM events WHERE type = 'product.stage.changed'`))
        .rowCount,
    ).toBe(0);
  });

  it('emissor que o tipo não prevê: 400', async () => {
    const cookie = await start({ ALLOW_TEST_INJECTION: '1' });
    const res = await apiPost(
      t,
      '/api/test/events',
      { ...stageChanged, actor: 'operator' },
      { cookie },
    );
    expect(res.statusCode).toBe(400);
    expect(res.json()).toMatchObject({ code: 'event.bad_actor' });
  });

  it('o banco continua barrando a identidade: api_rw não injeta como agente (403)', async () => {
    const cookie = await start({ ALLOW_TEST_INJECTION: '1' });
    const agentEvent = {
      type: 'agent.task.started',
      subject: { type: 'agent_task', id: 'task-1' },
      actor: 'agent:A1',
      payload: EVENT_EXAMPLES['agent.task.started'],
    };
    const res = await apiPost(t, '/api/test/events', agentEvent, { cookie });
    expect(res.statusCode).toBe(403);
    expect(res.json()).toMatchObject({ code: 'event.actor_forbidden' });
    expect(
      (await t.db.admin.query(`SELECT 1 FROM events WHERE actor LIKE 'agent:%'`)).rowCount,
    ).toBe(0);
  });

  it('tipo fora do catálogo: 400', async () => {
    const cookie = await start({ ALLOW_TEST_INJECTION: '1' });
    const res = await apiPost(
      t,
      '/api/test/events',
      { ...stageChanged, type: 'nao.existe' },
      { cookie },
    );
    expect(res.statusCode).toBe(400);
  });
});

/** `POST /api/test/briefing` (G-90): o e2e pede o briefing AGORA, sem esperar 08:30 nem 20:00. A montagem em si tem testes próprios. */
describe('POST /api/test/briefing (G-90)', () => {
  const MESSAGE_ID = '0199f5a0-7b1c-7d2e-8f3a-123456789abc';
  type Outcome = Awaited<ReturnType<BriefingTrigger>>;

  function recorder(
    result: Outcome = { outcome: 'queued', messageId: MESSAGE_ID, period: '2026-10-16' },
  ) {
    const calls: Array<{ kind: string; day: string | undefined }> = [];
    const trigger: BriefingTrigger = async (kind, day) => {
      calls.push({ kind, day });
      return result;
    };
    return { calls, trigger };
  }
  const evening = { kind: 'evening', day: '2026-10-16' };

  it('com a injeção desligada a rota não existe (404), mesmo com o compositor ligado', async () => {
    const { calls, trigger } = recorder();
    const cookie = await start({}, { briefing: trigger });
    const res = await apiPost(t, '/api/test/briefing', evening, { cookie });
    expect(res.statusCode).toBe(404);
    expect(calls).toEqual([]);
  });

  it('com a injeção ligada mas sem o compositor (um processo que não monta briefing), a rota também não existe', async () => {
    const cookie = await start({ ALLOW_TEST_INJECTION: '1' });
    expect((await apiPost(t, '/api/test/briefing', evening, { cookie })).statusCode).toBe(404);
  });

  it('exige sessão', async () => {
    const { calls, trigger } = recorder();
    await start({ ALLOW_TEST_INJECTION: '1' }, { briefing: trigger });
    expect((await apiPost(t, '/api/test/briefing', evening)).statusCode).toBe(401);
    expect(calls).toEqual([]);
  });

  it('monta o briefing do tipo e do dia pedidos e devolve 201 com o período e o id da mensagem', async () => {
    const { calls, trigger } = recorder();
    const cookie = await start({ ALLOW_TEST_INJECTION: '1' }, { briefing: trigger });

    const res = await apiPost(t, '/api/test/briefing', evening, { cookie });

    expect(res.statusCode).toBe(201);
    expect(res.json()).toEqual({ outcome: 'queued', period: '2026-10-16', messageId: MESSAGE_ID });
    expect(calls).toEqual([{ kind: 'evening', day: '2026-10-16' }]);
  });

  it('sem o dia, o compositor decide (hoje no relógio do dono); `duplicate` também é 201', async () => {
    const { calls, trigger } = recorder({
      outcome: 'duplicate',
      messageId: MESSAGE_ID,
      period: '2026-10-16',
    });
    const cookie = await start({ ALLOW_TEST_INJECTION: '1' }, { briefing: trigger });

    const res = await apiPost(t, '/api/test/briefing', { kind: 'morning' }, { cookie });

    expect(res.statusCode).toBe(201);
    expect(res.json()).toMatchObject({ outcome: 'duplicate' });
    expect(calls).toEqual([{ kind: 'morning', day: undefined }]);
  });

  it('a mesma Idempotency-Key não monta duas vezes', async () => {
    const { calls, trigger } = recorder();
    const cookie = await start({ ALLOW_TEST_INJECTION: '1' }, { briefing: trigger });
    const key = 'briefing-repetido-0001';

    await apiPost(t, '/api/test/briefing', evening, { cookie, key });
    const again = await apiPost(t, '/api/test/briefing', evening, { cookie, key });

    expect(again.headers['idempotency-replayed']).toBe('true');
    expect(calls).toHaveLength(1);
  });

  it('tipo fora de manhã/noite, dia mal formado ou campo a mais: 400, e o compositor não é chamado', async () => {
    const { calls, trigger } = recorder();
    const cookie = await start({ ALLOW_TEST_INJECTION: '1' }, { briefing: trigger });
    for (const body of [
      { kind: 'afternoon' },
      { kind: 'evening', day: '16/10/2026' },
      { kind: 'evening', day: 'hoje' },
      { kind: 'evening', extra: 1 },
      {},
    ]) {
      expect((await apiPost(t, '/api/test/briefing', body, { cookie })).statusCode).toBe(400);
    }
    expect(calls).toEqual([]);
  });

  it('um briefing descartado por atraso ou silêncio nunca vira sucesso: 500, e a chave não fica gravada para repetir', async () => {
    const { trigger } = recorder({ outcome: 'late', period: '2026-10-16' });
    const cookie = await start({ ALLOW_TEST_INJECTION: '1' }, { briefing: trigger });
    const key = 'briefing-descartado-001';

    const res = await apiPost(t, '/api/test/briefing', evening, { cookie, key });

    expect(res.statusCode).toBe(500);
    expect(
      (await t.db.admin.query(`SELECT 1 FROM api_idempotency WHERE key = $1`, [key])).rowCount,
    ).toBe(0);
  });
});

describe('produção', () => {
  it('a configuração recusa ligar a injeção', () => {
    expect(() =>
      loadApiConfig({
        NODE_ENV: 'production',
        ALFRED_ENV: 'production',
        DATABASE_URL: 'postgres://api_rw:senha@db/homefy',
        ALFRED_PUBLIC_URL: 'https://alfred.homefyshop.online',
        JARVIS_ORIGIN: 'https://hq.example.ts.net',
        WEBAUTHN_RP_ID: 'hq.example.ts.net',
        SESSION_SECRET: 'x'.repeat(48),
        CONNECTORS_MODE: 'real',
        ALLOW_TEST_INJECTION: '1',
      }),
    ).toThrow(/INV-017/);
  });

  it('e o servidor também: uma configuração montada à mão não consegue construir a rota em produção', async () => {
    const base = await createTestApp();
    try {
      const { buildServer } = await import('../../src/http/server');
      const forged = { ...base.config, env: 'production' as const, allowTestInjection: true };
      await expect(
        buildServer({ config: forged, pool: base.pool, logger: base.app.log }),
      ).rejects.toBeInstanceOf(InvariantError);
    } finally {
      await base.close();
    }
  });
});
