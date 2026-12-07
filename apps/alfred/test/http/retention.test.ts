/**
 * `/api/retention/*` (M7, T-723; G-179): o dono pede um rascunho de e-mail ao A9, lê a versão mais recente de cada fluxo e marca "colei no Klaviyo".
 * A API só ENFILEIRA (não escreve e-mail nem fala com o Klaviyo, INV-001); tudo exige sessão; o pedido é idempotente e só um espera por vez (INV-011);
 * marcar "colei" é registro do dono, único por rascunho, com evento no Ledger (INV-009).
 */
import type { RetentionDraft } from '@homefy/contracts/agents';
import {
  RetentionDraftAccepted,
  RetentionDraftsResponse,
  RetentionKlaviyoRequested,
  RetentionPastedResponse,
} from '@homefy/contracts/retention';
import { uuidv7 } from '@homefy/core';
import { installQueueSchema } from '@homefy/db';
import { createTestDatabase, type TestDatabase } from '@homefy/db/testing';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { a9 } from '../../src/agents/fake/a9';
import { PgBossQueue } from '../../src/lib/queue';
import { RETENTION_QUEUES, RetentionDraftJob } from '../../src/retention/queues';
import { SoftwareAuthenticator } from '../auth/authenticator';
import { apiPost, get, registerFirstPasskey } from '../auth/flows';
import { createTestApp, type TestApp } from './app';

let db: TestDatabase;
let queue: PgBossQueue;
let t: TestApp;
let off: TestApp;
let cookie: string;

const jobs = async (): Promise<{ data: unknown }[]> =>
  (
    await db.admin.query(`SELECT data FROM pgboss.job WHERE name = $1 ORDER BY created_on`, [
      RETENTION_QUEUES.draft,
    ])
  ).rows;

beforeAll(async () => {
  db = await createTestDatabase();
  await installQueueSchema(db.admin, {
    queues: [{ name: RETENTION_QUEUES.draft, policy: 'short' }],
  });
  queue = new PgBossQueue({ pool: db.pool('api_rw') });
  await queue.start();
  t = await createTestApp({ db, extra: { jobs: queue } });
  const phone = new SoftwareAuthenticator({
    rpId: t.config.webauthn.rpId,
    origin: t.config.jarvisOrigin,
  });
  cookie = (await registerFirstPasskey(t, phone)).cookie;
  off = await createTestApp({ db });
});
afterAll(async () => {
  await off.close();
  await t.close();
  await queue.stop();
  await db.close();
});

/** Um rascunho como o A9 o escreve, gravado direto (o processo dos agentes tem o papel que insere). */
async function seed(flow: RetentionDraft['flow'], version: number): Promise<string> {
  const draft = (await a9({
    agent: 'A9',
    input: {} as never,
    now: new Date('2026-10-23T12:00:00Z'),
    directives: new Set(),
    competitorsFor: () => [],
    toolbox: {
      tools: [],
      call: async (name: string) =>
        name === 'get_flow_spec'
          ? {
              ok: true,
              flow,
              flow_name_prefix: 'Homefy | Test',
              trigger: 'Trigger',
              emails:
                flow === 'campaign'
                  ? 1
                  : flow === 'post_purchase_review' || flow === 'winback'
                    ? 2
                    : 3,
              wait_hours: [1, 2, 3],
              exclusions: [],
              markets: ['US'],
            }
          : name === 'get_active_offers'
            ? { offers: [] }
            : { defined: false },
    },
  })) as RetentionDraft;
  const id = uuidv7();
  await db.pool('agents_rw').query(
    `INSERT INTO retention_drafts (id, flow, version, request_id, flow_name, offer_id, content, content_hash, brief)
     VALUES ($1, $2, $3, $4, $5, NULL, $6::jsonb, 'h', $7)`,
    [
      id,
      flow,
      version,
      uuidv7(),
      draft.flow_name,
      JSON.stringify(draft),
      flow === 'campaign' ? 'Kitchen organizers' : null,
    ],
  );
  return id;
}

describe('GET /api/retention/drafts', () => {
  it('exige sessão', async () => {
    expect((await t.app.inject({ method: 'GET', url: '/api/retention/drafts' })).statusCode).toBe(
      401,
    );
  });

  it('sem rascunho nenhum, devolve a lista vazia', async () => {
    const res = await get(t, '/api/retention/drafts', cookie);
    expect(res.statusCode, res.body).toBe(200);
    expect(RetentionDraftsResponse.parse(res.json()).drafts).toEqual([]);
  });

  it('devolve só a versão mais recente de cada fluxo, com o conteúdo para copiar', async () => {
    await seed('winback', 1);
    const latest = await seed('winback', 2);
    await seed('post_purchase_review', 1);
    const res = await get(t, '/api/retention/drafts', cookie);
    const { drafts } = RetentionDraftsResponse.parse(res.json());
    expect(drafts.map((d) => `${d.flow}:${d.version}`).sort()).toEqual([
      'post_purchase_review:1',
      'winback:2',
    ]);
    const winback = drafts.find((d) => d.flow === 'winback');
    expect(winback?.id).toBe(latest);
    expect(winback?.pastedAt).toBeNull();
    expect(winback?.emails[0]?.plain_text).toContain('{% unsubscribe %}');
    expect(winback?.ownerNote).toHaveLength(3);
  });
});

describe('POST /api/retention/drafts', () => {
  it('exige sessão', async () => {
    const res = await apiPost(t, '/api/retention/drafts', { flow: 'winback' });
    expect(res.statusCode).toBe(401);
    expect(await jobs()).toHaveLength(0);
  });

  it('recusa um fluxo que não existe e um corpo com campo a mais', async () => {
    expect(
      (await apiPost(t, '/api/retention/drafts', { flow: 'sms_blast' }, { cookie })).statusCode,
    ).toBe(400);
    expect(
      (await apiPost(t, '/api/retention/drafts', { flow: 'winback', channel: 'sms' }, { cookie }))
        .statusCode,
    ).toBe(400);
  });

  it('enfileira UM pedido e responde 202; o job é o contrato do agents', async () => {
    const res = await apiPost(
      t,
      '/api/retention/drafts',
      { flow: 'abandoned_checkout' },
      { cookie },
    );
    expect(res.statusCode, res.body).toBe(202);
    const accepted = RetentionDraftAccepted.parse(res.json());
    const [job] = await jobs();
    expect(RetentionDraftJob.parse(job?.data)).toEqual({
      flow: 'abandoned_checkout',
      requestId: accepted.requestId,
    });
  });

  it('com um pedido já esperando, o segundo é recusado (409): custo não empilha', async () => {
    const res = await apiPost(t, '/api/retention/drafts', { flow: 'winback' }, { cookie });
    expect(res.statusCode, res.body).toBe(409);
    expect(res.json()).toMatchObject({ code: 'retention.draft_pending' });
    expect(await jobs()).toHaveLength(1);
  });

  it('a mesma Idempotency-Key repete a resposta sem enfileirar de novo', async () => {
    await db.admin.query(`DELETE FROM pgboss.job WHERE name = $1`, [RETENTION_QUEUES.draft]);
    const key = 'retention-key-0001';
    const first = await apiPost(t, '/api/retention/drafts', { flow: 'winback' }, { cookie, key });
    const again = await apiPost(t, '/api/retention/drafts', { flow: 'winback' }, { cookie, key });
    expect(first.statusCode).toBe(202);
    expect(again.json()).toEqual(first.json());
    expect(await jobs()).toHaveLength(1);
  });

  it('sem fila neste ambiente, responde 503', async () => {
    const res = await apiPost(off, '/api/retention/drafts', { flow: 'winback' }, { cookie });
    expect(res.statusCode, res.body).toBe(503);
    expect(res.json()).toMatchObject({ code: 'retention.unavailable' });
  });
});

describe('POST /api/retention/drafts/:id/pasted', () => {
  it('marca que o dono colou no Klaviyo, uma vez só, com evento do dono no Ledger', async () => {
    const id = await seed('welcome_early_access', 1);
    const first = await apiPost(t, `/api/retention/drafts/${id}/pasted`, {}, { cookie });
    expect(first.statusCode, first.body).toBe(200);
    const marked = RetentionPastedResponse.parse(first.json());
    const again = await apiPost(t, `/api/retention/drafts/${id}/pasted`, {}, { cookie });
    expect(RetentionPastedResponse.parse(again.json()).pastedAt).toBe(marked.pastedAt);

    const { rows } = await db.admin.query<{ actor: string; payload: Record<string, unknown> }>(
      `SELECT actor, payload FROM events WHERE type = 'retention.draft.pasted' AND subject_id = $1`,
      [id],
    );
    expect(rows).toHaveLength(1);
    expect(rows[0]).toMatchObject({
      actor: 'operator',
      payload: { draftId: id, flow: 'welcome_early_access', version: 1 },
    });

    const list = RetentionDraftsResponse.parse(
      (await get(t, '/api/retention/drafts', cookie)).json(),
    );
    expect(list.drafts.find((d) => d.id === id)?.pastedAt).toBe(marked.pastedAt);
  });

  it('rascunho que não existe: 404', async () => {
    const res = await apiPost(t, `/api/retention/drafts/${uuidv7()}/pasted`, {}, { cookie });
    expect(res.statusCode).toBe(404);
  });
});

describe('o processo dos agentes não está na rota', () => {
  it('a API só LÊ os rascunhos e INSERE o registro de "colei"; não grava rascunho (INV-001)', async () => {
    await expect(
      db.pool('api_rw').query(
        `INSERT INTO retention_drafts (id, flow, version, request_id, flow_name, content, content_hash)
         VALUES ($1, 'winback', 99, $2, 'x', '{}'::jsonb, 'h')`,
        [uuidv7(), uuidv7()],
      ),
    ).rejects.toThrow(/permission denied/);
  });
});

describe('campanha com tema (T-729)', () => {
  it('a campanha sem tema é recusada (400); um fluxo com tema também', async () => {
    expect(
      (await apiPost(t, '/api/retention/drafts', { flow: 'campaign' }, { cookie })).statusCode,
    ).toBe(400);
    expect(
      (await apiPost(t, '/api/retention/drafts', { flow: 'winback', brief: 'x y z' }, { cookie }))
        .statusCode,
    ).toBe(400);
  });

  it('com o tema, enfileira o pedido levando o tema para o A9', async () => {
    await db.admin.query(`DELETE FROM pgboss.job WHERE name = $1`, [RETENTION_QUEUES.draft]);
    const res = await apiPost(
      t,
      '/api/retention/drafts',
      { flow: 'campaign', brief: 'Kitchen organizers for the holidays' },
      { cookie },
    );
    expect(res.statusCode, res.body).toBe(202);
    const queued = (await jobs()).map((j) => RetentionDraftJob.parse(j.data));
    expect(queued.at(-1)).toMatchObject({
      flow: 'campaign',
      brief: 'Kitchen organizers for the holidays',
    });
    await db.admin.query(`DELETE FROM pgboss.job WHERE name = $1`, [RETENTION_QUEUES.draft]);
  });

  it('o banco recusa campanha sem tema e fluxo com tema', async () => {
    const insert = (flow: string, brief: string | null) =>
      db.pool('agents_rw').query(
        `INSERT INTO retention_drafts (id, flow, version, request_id, flow_name, content, content_hash, brief)
         VALUES ($1, $2, 99, $3, 'x', '{}'::jsonb, 'h', $4)`,
        [uuidv7(), flow, uuidv7(), brief],
      );
    await expect(insert('campaign', null)).rejects.toThrow(/retention_drafts_brief_campaign/);
    await expect(insert('winback', 'tema')).rejects.toThrow(/retention_drafts_brief_campaign/);
  });
});

describe('POST /api/retention/drafts/:id/klaviyo (T-730)', () => {
  it('exige sessão; rascunho que não existe: 404', async () => {
    const id = uuidv7();
    expect((await apiPost(t, `/api/retention/drafts/${id}/klaviyo`, {})).statusCode).toBe(401);
    expect(
      (await apiPost(t, `/api/retention/drafts/${id}/klaviyo`, {}, { cookie })).statusCode,
    ).toBe(404);
  });

  it('abre UM cartão `retention.klaviyo_draft`; pedir de novo devolve o mesmo; a tela mostra que espera o dono', async () => {
    const id = await seed('campaign', 1);
    const first = await apiPost(t, `/api/retention/drafts/${id}/klaviyo`, {}, { cookie });
    expect(first.statusCode, first.body).toBe(201);
    const { proposalId } = RetentionKlaviyoRequested.parse(first.json());
    const { rows } = await db.admin.query<{ target: unknown; payload: unknown; status: string }>(
      `SELECT target, payload, status FROM proposals WHERE id = $1`,
      [proposalId],
    );
    expect(rows[0]?.target).toEqual({ type: 'retention_draft', draftId: id });
    expect(rows[0]?.payload).toEqual({ flow: 'campaign', version: 1, emails: 1 });

    const again = await apiPost(t, `/api/retention/drafts/${id}/klaviyo`, {}, { cookie });
    expect(again.statusCode).toBe(200);
    expect(RetentionKlaviyoRequested.parse(again.json()).proposalId).toBe(proposalId);
    const n = await db.admin.query(
      `SELECT 1 FROM proposals WHERE action_type = 'retention.klaviyo_draft' AND target ->> 'draftId' = $1`,
      [id],
    );
    expect(n.rowCount).toBe(1);

    const view = RetentionDraftsResponse.parse(
      (await get(t, '/api/retention/drafts', cookie)).json(),
    ).drafts.find((d) => d.id === id);
    expect(view?.brief).toBe('Kitchen organizers');
    expect(view?.klaviyo).toMatchObject({ state: 'awaiting_approval', proposalId });
  });

  it('já criado no Klaviyo: 409 com a frase para o dono; a tela mostra criado', async () => {
    const id = await seed('campaign', 2);
    const res = await apiPost(t, `/api/retention/drafts/${id}/klaviyo`, {}, { cookie });
    const { proposalId } = RetentionKlaviyoRequested.parse(res.json());
    await db.pool('executor_rw').query(
      `INSERT INTO retention_klaviyo_drafts (id, draft_id, proposal_id, mode, template_ids, campaign_id, rollback_ref)
       VALUES ($1, $2, $3, 'fake', ARRAY['FAKET1'], 'FAKEC1', 'fake:klaviyo:campaign:FAKEC1;template:FAKET1')`,
      [uuidv7(), id, proposalId],
    );
    const again = await apiPost(t, `/api/retention/drafts/${id}/klaviyo`, {}, { cookie });
    expect(again.statusCode).toBe(409);
    expect(again.body).toContain('já está no Klaviyo');
    const view = RetentionDraftsResponse.parse(
      (await get(t, '/api/retention/drafts', cookie)).json(),
    ).drafts.find((d) => d.id === id);
    expect(view?.klaviyo).toMatchObject({
      state: 'created',
      campaignId: 'FAKEC1',
      templateIds: ['FAKET1'],
      mode: 'fake',
    });
  });

  it('a API não grava o registro do Klaviyo (só o executor, INV-001)', async () => {
    await expect(
      db.pool('api_rw').query(`INSERT INTO retention_klaviyo_drafts (id) VALUES ($1)`, [uuidv7()]),
    ).rejects.toThrow(/permission denied/);
  });
});
