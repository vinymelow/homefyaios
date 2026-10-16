/**
 * `GET /api/messages` (a gaveta de comunicação; IMPLEMENTATION.md §11.2 e §12.4; G-90): Postgres 17 de verdade e o app inteiro.
 *
 *   INV-004/INV-025 a mensagem de quem não é o dono vem SEM corpo (o texto nem foi guardado);
 *   INV-016         exige a sessão do dono;
 *   §11.1           paginação por cursor sobre `(created_at, id)`: sem pular nem repetir, mesmo com instantes iguais.
 */
import { uuidv7 } from '@homefy/core';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { PolicyEngine } from '../../src/policy/engine';
import { loadPolicyConfig } from '../../src/policy/loader';
import { SoftwareAuthenticator } from '../auth/authenticator';
import { get, registerFirstPasskey } from '../auth/flows';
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

const admin = (sql: string, params: unknown[] = []) => t.db.admin.query(sql, params);

/** Um instante de hoje, `minutes` minutos atrás, com um sufixo de microssegundos para os empates ficarem sob controle. */
const ago = (minutes: number, micros = '000000'): string =>
  new Date(Date.now() - minutes * 60_000)
    .toISOString()
    .replace(/\.\d{3}Z$/, `.${micros.slice(0, 3)}Z`);

let counter = 0;
interface Seed {
  direction: 'in' | 'out';
  kind: 'command' | 'text' | 'card' | 'briefing' | 'alert' | 'reply';
  /** O estado FINAL; a linha nasce no inicial e anda até ele, como no sistema. */
  status: 'received' | 'handled' | 'ignored' | 'queued' | 'sent' | 'failed' | 'skipped';
  body?: string | null;
  createdAt: string;
  approvalId?: string;
  parsedCommand?: object;
  sendAfter?: string;
  severity?: 'normal' | 'critical';
  id?: string;
}
async function seed(s: Seed): Promise<string> {
  const id = s.id ?? uuidv7();
  counter += 1;
  const initial =
    s.direction === 'in' ? (s.status === 'ignored' ? 'ignored' : 'received') : 'queued';
  await admin(
    `INSERT INTO messages (id, channel, direction, kind, status, severity, external_id, body, parsed_command,
                           approval_id, dedupe_key, send_after, ignored_reason, created_at)
     VALUES ($1, 'whatsapp', $2, $3, $4, $5, $6, $7, $8::jsonb, $9, $10, $11, $12, $13::timestamptz)`,
    [
      id,
      s.direction,
      s.kind,
      initial,
      s.severity ?? 'normal',
      s.direction === 'in' ? `in-${counter}-${id}` : null,
      s.status === 'ignored' ? null : (s.body ?? `texto ${counter}`),
      s.parsedCommand === undefined ? null : JSON.stringify(s.parsedCommand),
      s.approvalId ?? null,
      s.direction === 'out' ? `seed:${id}` : null,
      s.sendAfter ?? null,
      s.status === 'ignored' ? 'not_operator' : null,
      s.createdAt,
    ],
  );
  if (s.status === 'handled') {
    await admin(`UPDATE messages SET status = 'handled', handled_at = now() WHERE id = $1`, [id]);
  }
  if (s.status === 'sent') {
    await admin(`UPDATE messages SET status = 'sending', attempts = 1 WHERE id = $1`, [id]);
    await admin(
      `UPDATE messages SET status = 'sent', external_id = $2, sent_at = created_at + interval '2 seconds' WHERE id = $1`,
      [id, `wa-${id}`],
    );
  }
  if (s.status === 'failed') {
    await admin(`UPDATE messages SET status = 'sending', attempts = 1 WHERE id = $1`, [id]);
    await admin(
      `UPDATE messages SET status = 'failed', attempts = 5, last_error = 'segredo-do-erro' WHERE id = $1`,
      [id],
    );
  }
  if (s.status === 'skipped') {
    await admin(`UPDATE messages SET status = 'skipped' WHERE id = $1`, [id]);
  }
  return id;
}

async function openCard(): Promise<{ code: number; approvalId: string }> {
  const engine = new PolicyEngine({ pool: t.pool, config: loadPolicyConfig() });
  const proposalId = uuidv7();
  await t.pool.query(
    `INSERT INTO proposals (id, proposed_by, action_type, target, payload, rationale, risk, money_at_risk_cents, expires_at)
     VALUES ($1, 'operator', 'klaviyo.send_campaign', '{}'::jsonb, '{}', 'campanha de teste', 'low', 0, now() + interval '1 day')`,
    [proposalId],
  );
  await engine.evaluateProposal(proposalId);
  const { rows } = await t.db.admin.query<{ id: string; short_code: number }>(
    'SELECT id, short_code FROM approvals WHERE proposal_id = $1',
    [proposalId],
  );
  return {
    code: (rows[0] as { short_code: number }).short_code,
    approvalId: (rows[0] as { id: string }).id,
  };
}

interface Page {
  items: Array<Record<string, unknown> & { id: string }>;
  nextCursor: string | null;
}
const page = async (query = '') => {
  const res = await get(t, `/api/messages${query}`, cookie);
  return { res, body: res.json<Page>() };
};

describe('acesso', () => {
  it('sem sessão do dono: 401', async () => {
    expect((await get(t, '/api/messages')).statusCode).toBe(401);
  });

  it('sem mensagens: página vazia, sem próximo cursor', async () => {
    const { res, body } = await page();
    expect(res.statusCode).toBe(200);
    expect(body).toEqual({ items: [], nextCursor: null });
  });
});

describe('o que a gaveta mostra', () => {
  it('da mais nova para a mais antiga, com o estado de cada mensagem e o cartão citado', async () => {
    const card = await openCard();
    const oldest = await seed({
      direction: 'in',
      kind: 'command',
      status: 'handled',
      body: 'STATUS',
      createdAt: ago(60),
      parsedCommand: { kind: 'status' },
    });
    const sent = await seed({
      direction: 'out',
      kind: 'card',
      status: 'sent',
      body: 'DECISÃO #1',
      createdAt: ago(30),
      approvalId: card.approvalId,
    });
    const failed = await seed({
      direction: 'out',
      kind: 'alert',
      status: 'failed',
      severity: 'critical',
      createdAt: ago(10),
    });
    const queued = await seed({
      direction: 'out',
      kind: 'briefing',
      status: 'queued',
      createdAt: ago(5),
      sendAfter: new Date(Date.now() + 3_600_000).toISOString(),
    });

    const { body } = await page();

    expect(body.items.map((m) => m.id)).toEqual([queued, failed, sent, oldest]);
    const byId = Object.fromEntries(body.items.map((m) => [m.id, m]));
    expect(byId[oldest]).toMatchObject({
      direction: 'in',
      kind: 'command',
      status: 'handled',
      body: 'STATUS',
      command: 'status',
      approvalCode: null,
      attempts: 0,
    });
    expect(byId[oldest]?.handledAt).toEqual(expect.any(String));
    expect(byId[sent]).toMatchObject({
      direction: 'out',
      kind: 'card',
      status: 'sent',
      approvalCode: card.code,
      attempts: 1,
      scheduledFor: null,
    });
    expect(byId[sent]?.sentAt).toEqual(expect.any(String));
    expect(byId[failed]).toMatchObject({
      status: 'failed',
      severity: 'critical',
      attempts: 5,
      sentAt: null,
    });
    expect(byId[queued]).toMatchObject({ status: 'queued', kind: 'briefing' });
    expect(byId[queued]?.scheduledFor).toEqual(expect.any(String));
  });

  it('INV-004 · a mensagem de quem não é o dono vem sem corpo, só com o motivo', async () => {
    const id = await seed({ direction: 'in', kind: 'text', status: 'ignored', createdAt: ago(1) });
    const { body } = await page();
    expect(body.items[0]).toMatchObject({
      id,
      status: 'ignored',
      body: null,
      ignoredReason: 'not_operator',
    });
  });

  it('o erro do envio (texto da Evolution) nunca vai ao Jarvis, só o número de tentativas', async () => {
    await seed({ direction: 'out', kind: 'alert', status: 'failed', createdAt: ago(1) });
    const res = await get(t, '/api/messages', cookie);
    expect(res.body).not.toContain('segredo-do-erro');
  });

  it('`scheduledFor` só existe para a saída na fila com hora no futuro (não para a que já podia sair, nem para a enviada)', async () => {
    const past = await seed({
      direction: 'out',
      kind: 'reply',
      status: 'queued',
      createdAt: ago(3),
      sendAfter: ago(2),
    });
    const future = await seed({
      direction: 'out',
      kind: 'card',
      status: 'queued',
      createdAt: ago(2),
      sendAfter: new Date(Date.now() + 600_000).toISOString(),
    });
    const { body } = await page();
    const byId = Object.fromEntries(body.items.map((m) => [m.id, m]));
    expect(byId[past]?.scheduledFor).toBeNull();
    expect(byId[future]?.scheduledFor).toEqual(expect.any(String));
  });
});

describe('paginação por cursor', () => {
  it('páginas de 3: sem repetir nem pular, e o último cursor é nulo', async () => {
    const ids: string[] = [];
    for (let i = 7; i >= 1; i -= 1) {
      ids.push(
        await seed({ direction: 'out', kind: 'reply', status: 'sent', createdAt: ago(i * 10) }),
      );
    }
    const newestFirst = [...ids].reverse();

    const first = await page('?limit=3');
    const second = await page(
      `?limit=3&cursor=${encodeURIComponent(first.body.nextCursor as string)}`,
    );
    const third = await page(
      `?limit=3&cursor=${encodeURIComponent(second.body.nextCursor as string)}`,
    );

    expect(first.body.items.map((m) => m.id)).toEqual(newestFirst.slice(0, 3));
    expect(second.body.items.map((m) => m.id)).toEqual(newestFirst.slice(3, 6));
    expect(third.body.items.map((m) => m.id)).toEqual(newestFirst.slice(6));
    expect(third.body.nextCursor).toBeNull();
  });

  it('mensagens com o MESMO instante não se perdem nas bordas da página (desempate pelo id)', async () => {
    const at = ago(5);
    const ids = [
      await seed({ direction: 'out', kind: 'reply', status: 'sent', createdAt: at }),
      await seed({ direction: 'out', kind: 'reply', status: 'sent', createdAt: at }),
      await seed({ direction: 'out', kind: 'reply', status: 'sent', createdAt: at }),
      await seed({ direction: 'out', kind: 'reply', status: 'sent', createdAt: at }),
    ];
    const seen: string[] = [];
    let cursor: string | null = null;
    for (let guard = 0; guard < 10; guard += 1) {
      const { body } = await page(
        `?limit=1${cursor === null ? '' : `&cursor=${encodeURIComponent(cursor)}`}`,
      );
      seen.push(...body.items.map((m) => m.id));
      cursor = body.nextCursor;
      if (cursor === null) break;
    }
    expect(seen).toHaveLength(4);
    expect(new Set(seen)).toEqual(new Set(ids));
  });

  it('o instante com microssegundos não se perde: o cursor leva a precisão do banco', async () => {
    const base = ago(20).slice(0, 19);
    await seed({
      direction: 'out',
      kind: 'reply',
      status: 'sent',
      createdAt: `${base}.123456Z`,
      body: 'a',
    });
    await seed({
      direction: 'out',
      kind: 'reply',
      status: 'sent',
      createdAt: `${base}.123789Z`,
      body: 'b',
    });
    const first = await page('?limit=1');
    const second = await page(
      `?limit=1&cursor=${encodeURIComponent(first.body.nextCursor as string)}`,
    );
    expect([first.body.items[0]?.body, second.body.items[0]?.body]).toEqual(['b', 'a']);
  });

  it('cursor mal formado ou limite fora da faixa: 400', async () => {
    for (const query of [
      '?cursor=abc',
      '?cursor=2026-10-16',
      '?limit=0',
      '?limit=101',
      '?limit=x',
    ]) {
      expect((await get(t, `/api/messages${query}`, cookie)).statusCode, query).toBe(400);
    }
  });
});
