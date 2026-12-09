/**
 * A voz de ponta a ponta pela REDE (T-408; ADR-040 pontos 2, 3 e 8; INV-013, INV-026): o app inteiro escutando numa porta de
 * verdade, o serviço `fake-ultravox` atrás de HTTP e o cliente HTTP que roda em produção entre os dois. É o que a pilha do e2e faz,
 * sem o Compose: o `alfred-api` cria a chamada na Ultravox falsa por HTTP, e a Ultravox falsa, no papel do modelo, chama as
 * ferramentas do `alfred-api` por HTTP, com o cabeçalho e o token que a definição manda.
 */
import { uuidv7 } from '@homefy/core';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import {
  startFakeUltravoxService,
  type FakeUltravoxService,
} from '../../src/connectors/ultravox/fake';
import { PolicyEngine } from '../../src/policy/engine';
import { loadPolicyConfig } from '../../src/policy/loader';
import { SoftwareAuthenticator } from '../auth/authenticator';
import { apiPost, registerFirstPasskey } from '../auth/flows';
import { createTestApp, type TestApp } from '../http/app';

let t: TestApp;
let service: FakeUltravoxService;
let cookie: string;

beforeEach(async () => {
  service = await startFakeUltravoxService({ port: 0 });
  t = await createTestApp({ env: { ULTRAVOX_FAKE_URL: service.url } });
  await t.app.listen({ port: 0, host: '127.0.0.1' });
  const address = t.app.server.address();
  const port = typeof address === 'object' && address !== null ? address.port : 0;
  // As ferramentas apontam para o endereço PÚBLICO da definição; na pilha local ele não é alcançável, então a falsa troca só a origem.
  service.setToolsOrigin(`http://127.0.0.1:${port}`);
  const phone = new SoftwareAuthenticator({
    rpId: t.config.webauthn.rpId,
    origin: t.config.jarvisOrigin,
  });
  cookie = (await registerFirstPasskey(t, phone)).cookie;
  await t.db.admin.query(
    `INSERT INTO limits (key, value, updated_by) VALUES ('voice.daily_minutes_cap', 60, 'operator')`,
  );
});
afterEach(async () => {
  await t.close();
  await service.close();
});

const invoke = async (callId: string, body: Record<string, unknown>) =>
  (await (
    await fetch(`${service.url}/__fake/calls/${encodeURIComponent(callId)}/invoke`, {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify(body),
    })
  ).json()) as { status: number; body: { result?: string } | null };

async function session(): Promise<{ callId: string; externalId: string }> {
  const res = await apiPost(t, '/api/voice/session', {}, { cookie });
  expect(res.statusCode).toBe(201);
  const { callId } = res.json<{ callId: string }>();
  const [row] = (
    await t.db.admin.query<{ external_call_id: string }>(
      'SELECT external_call_id FROM voice_calls WHERE id = $1',
      [callId],
    )
  ).rows;
  return { callId, externalId: (row as { external_call_id: string }).external_call_id };
}

async function openCard(): Promise<number> {
  const engine = new PolicyEngine({ pool: t.pool, config: loadPolicyConfig() });
  const proposalId = uuidv7();
  await t.pool.query(
    `INSERT INTO proposals (id, proposed_by, action_type, target, payload, rationale, risk, money_at_risk_cents, expires_at)
     VALUES ($1, 'operator', 'klaviyo.send_campaign', '{}'::jsonb, '{}', 'campanha de teste', 'low', 0, now() + interval '1 day')`,
    [proposalId],
  );
  await engine.evaluateProposal(proposalId);
  const { rows } = await t.db.admin.query<{ short_code: number }>(
    'SELECT short_code FROM approvals WHERE proposal_id = $1',
    [proposalId],
  );
  return (rows[0] as { short_code: number }).short_code;
}

describe('pela rede, como na pilha de ponta a ponta', () => {
  it('o alfred-api cria a chamada na Ultravox falsa por HTTP e devolve o `fake:`; o token vai só na definição', async () => {
    const { callId, externalId } = await session();
    const calls = (await (await fetch(`${service.url}/__fake/calls`)).json()) as Array<{
      callId: string;
      maxDuration: string;
      tools: Array<{ name: string; kind: string }>;
    }>;
    expect(calls.map((c) => c.callId)).toEqual([externalId]);
    expect(calls[0]?.maxDuration).toBe('600s');
    expect(calls[0]?.tools).toHaveLength(15); // treze de servidor e duas de cliente (M12)
    const [row] = (
      await t.db.admin.query<{ mode: string }>('SELECT mode FROM voice_calls WHERE id = $1', [
        callId,
      ])
    ).rows;
    expect(row?.mode).toBe('fake');
  });

  it('o modelo (a Ultravox falsa) chama as ferramentas do alfred-api pela rede, com o cabeçalho e o token da definição', async () => {
    const { externalId } = await session();
    const code = await openCard();

    const status = await invoke(externalId, { tool: 'get_status' });
    expect(status.status).toBe(200);
    expect(status.body?.result).toContain('1 cartão aberto');

    const list = await invoke(externalId, { tool: 'list_pending_decisions' });
    expect(list.body?.result).toContain(`Cartão ${code}:`);
  });

  it('sem o cabeçalho, ou com o token de outra chamada, o alfred-api responde 401 pela rede', async () => {
    const { externalId } = await session();
    expect((await invoke(externalId, { tool: 'get_status', omitAuth: true })).status).toBe(401);
    expect((await invoke(externalId, { tool: 'get_status', token: 'a'.repeat(43) })).status).toBe(
      401,
    );
    expect((await invoke(externalId, { tool: 'get_status' })).status).toBe(200);
  });

  it('o `decide` pela rede: fase 1 devolve a frase; sem a fala do dono a fase 2 não decide; com ela, decide', async () => {
    const { callId, externalId } = await session();
    const code = await openCard();

    const phase1 = await invoke(externalId, {
      tool: 'decide',
      args: { code, decision: 'approve' },
    });
    expect(phase1.body?.result).toContain(`«confirmo ${code}»`);

    const tooSoon = await invoke(externalId, {
      tool: 'decide',
      args: { code, decision: 'approve' },
    });
    expect(tooSoon.body?.result).toContain('Ainda não ouvi a confirmação');

    const heard = await apiPost(
      t,
      `/api/voice/session/${callId}/heard`,
      { utterance: `confirmo ${code}` },
      { cookie },
    );
    expect(heard.json()).toEqual({ matched: true, untrusted: false });
    const done = await invoke(externalId, { tool: 'decide', args: { code, decision: 'approve' } });
    expect(done.body?.result).toContain(`Aprovado o cartão ${code}`);
    const { rows } = await t.db.admin.query<{ decision: string; decided_via: string }>(
      'SELECT decision, decided_via FROM approvals WHERE short_code = $1',
      [code],
    );
    expect(rows).toEqual([{ decision: 'approve', decided_via: 'voice' }]);
  });

  it('`engage_killswitch` pela rede sobe o kill switch, e `PARAR` por voz vale mesmo sem nenhum cartão', async () => {
    const { externalId } = await session();
    const out = await invoke(externalId, {
      tool: 'engage_killswitch',
      args: { level: 3, reason: 'parar tudo' },
    });
    expect(out.body?.result).toContain('Kill switch no nível 3: tudo parado.');
    const { rows } = await t.db.admin.query<{ level: number }>('SELECT level FROM killswitch');
    expect(rows[0]?.level).toBe(3);
  });

  it('a Ultravox falsa fora do ar: o alfred-api responde 502 e não grava a chamada; depois volta', async () => {
    await fetch(`${service.url}/__fake/faults`, {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ kind: 'http', status: 503 }),
    });
    const res = await apiPost(t, '/api/voice/session', {}, { cookie });
    expect(res.statusCode).toBe(502);
    expect((await t.db.admin.query('SELECT 1 FROM voice_calls')).rowCount).toBe(0);
    expect((await apiPost(t, '/api/voice/session', {}, { cookie })).statusCode).toBe(201);
  });
});
