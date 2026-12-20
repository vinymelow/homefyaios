/**
 * Comentário → direct de ponta a ponta (M15; ADR-073) com o servidor REAL e o Postgres real, cada passo no papel dele:
 *
 *   webhook (api_rw)  GET de verificação; POST sem assinatura é 401; "I want" vira `social_comments` + `social.comment.received` sem o texto
 *                     nem o autor (INV-004); a reentrega não duplica; comentário sem a palavra e o da própria conta não entram;
 *   vigia (scheduler) sem produto ligado nada acontece; ligar o post (POST /api/social/links) responde o atrasado; uma proposta por comentário;
 *   política (api)    POL-SOCIAL-001 libera sozinha (ALLOW), sem cartão;
 *   executor (X3)     manda UMA resposta privada pela Meta falsa com o link + UTM, grava `social_comment_replies`, `social.comment.replied` e o
 *                     `rollback_ref` (INV-003); repetir não envia de novo; produto fora do ar = nada sai.
 */
import { uuidv7 } from '@homefy/core';
import type { TestDatabase } from '@homefy/db/testing';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { signMetaBody } from '../../src/connectors/meta-social/webhook';
import { createExecutorMetaSocial } from '../../src/connectors/meta-social/writer-access';
import { SocialReplyExecutor } from '../../src/executors/social-reply';
import { loadEvent } from '../../src/ledger/event-job';
import { PolicyEngine } from '../../src/policy/engine';
import { loadPolicyConfig } from '../../src/policy/loader';
import { loadSocialConfig } from '../../src/social/config';
import { handleSocialEvent } from '../../src/social/watcher';
import { SoftwareAuthenticator } from '../auth/authenticator';
import { apiPost, get, registerFirstPasskey } from '../auth/flows';
import { captureLogger } from '../helpers';
import { createTestApp, type TestApp } from '../http/app';

const APP_SECRET = 'a'.repeat(32);
const VERIFY_TOKEN = 'verify-token-for-tests-123';
const IG_USER = '17841400000000001';
const POST = '17890000000000111';

let t: TestApp;
let db: TestDatabase;
let cookie: string;
const log = captureLogger();
const config = loadSocialConfig();
const policy = loadPolicyConfig();

beforeAll(async () => {
  t = await createTestApp({
    env: { META_APP_SECRET: APP_SECRET, META_WEBHOOK_VERIFY_TOKEN: VERIFY_TOKEN },
  });
  db = t.db;
  const phone = new SoftwareAuthenticator({
    rpId: t.config.webauthn.rpId,
    origin: t.config.jarvisOrigin,
  });
  cookie = (await registerFirstPasskey(t, phone)).cookie;
});
afterAll(async () => {
  await t.close();
});

let seq = 0;
const igComment = (
  text: string,
  opts: { from?: string; commentId?: string; post?: string } = {},
) => ({
  object: 'instagram',
  entry: [
    {
      id: IG_USER,
      time: Math.floor(Date.now() / 1000) - 60,
      changes: [
        {
          field: 'comments',
          value: {
            id: opts.commentId ?? `1790000000${String(1000 + (seq += 1))}`,
            text,
            from: { id: opts.from ?? '5550000000001', username: 'someone' },
            media: { id: opts.post ?? POST, media_product_type: 'REELS' },
          },
        },
      ],
    },
  ],
});

function deliver(body: unknown, signature?: string | null) {
  const raw = JSON.stringify(body);
  const headers: Record<string, string> = { 'content-type': 'application/json' };
  const sig = signature === undefined ? signMetaBody(Buffer.from(raw), APP_SECRET) : signature;
  if (sig !== null) headers['x-hub-signature-256'] = sig;
  return t.app.inject({ method: 'POST', url: '/webhooks/meta', headers, payload: raw });
}

const rows = async <R extends object = Record<string, unknown>>(
  sql: string,
  params: unknown[] = [],
) => (await db.admin.query<R>(sql, params)).rows;

async function seedProduct(status: 'ACTIVE' | 'DRAFT' = 'ACTIVE'): Promise<string> {
  const id = uuidv7();
  await db.admin.query(
    `INSERT INTO products (id, title, stage, handle, shopify_status) VALUES ($1, 'Fridge Organizer', 'PUBLISHED', $2, $3)`,
    [id, `fridge-organizer-${id.slice(-6)}`, status],
  );
  return id;
}

/** O despachante, à mão: cada evento social no vigia, cada proposta na política. */
async function runWatcher(type: string): Promise<number> {
  const events = await rows<{ id: string }>(
    `SELECT id FROM events WHERE type = $1 ORDER BY seq DESC LIMIT 1`,
    [type],
  );
  const event = await loadEvent(db.admin, events[0]!.id);
  return handleSocialEvent(
    { pool: db.pool('scheduler_rw'), config: () => config, logger: log },
    event,
  );
}

async function evaluateOpen(): Promise<string[]> {
  const engine = new PolicyEngine({ pool: db.pool('api_rw'), config: policy, logger: log });
  const open = await rows<{ id: string }>(
    `SELECT id FROM proposals WHERE action_type = 'social.comment_reply' AND status = 'pending_policy'`,
  );
  for (const p of open) await engine.evaluateProposal(p.id);
  return open.map((p) => p.id);
}

describe('webhook da Meta', () => {
  it('verificação do endpoint: o token certo devolve o desafio; outro token é 403', async () => {
    const ok = await t.app.inject({
      method: 'GET',
      url: `/webhooks/meta?hub.mode=subscribe&hub.verify_token=${VERIFY_TOKEN}&hub.challenge=12345`,
    });
    expect(ok.statusCode).toBe(200);
    expect(ok.body).toBe('12345');
    const bad = await t.app.inject({
      method: 'GET',
      url: '/webhooks/meta?hub.mode=subscribe&hub.verify_token=wrong-token-xxxxxxx&hub.challenge=1',
    });
    expect(bad.statusCode).toBe(403);
  });

  it('INV-011: sem assinatura ou com assinatura errada é 401 e nada é gravado', async () => {
    expect((await deliver(igComment('I want'), null)).statusCode).toBe(401);
    expect((await deliver(igComment('I want'), `sha256=${'0'.repeat(64)}`)).statusCode).toBe(401);
    expect(await rows(`SELECT 1 FROM social_comments`)).toHaveLength(0);
  });

  it('"I want" entra só com ids (INV-004); reentrega não duplica; sem a palavra ou da própria conta não entra', async () => {
    const body = igComment('I WANT!! 😍', { commentId: '17900000000000001' });
    expect((await deliver(body)).statusCode).toBe(200);
    expect((await deliver(body)).statusCode).toBe(200);
    expect((await deliver(igComment('love it'))).statusCode).toBe(200);
    expect((await deliver(igComment('i want', { from: IG_USER }))).statusCode).toBe(200);

    const stored = await rows<Record<string, unknown>>(`SELECT * FROM social_comments`);
    expect(stored).toHaveLength(1);
    expect(stored[0]).toMatchObject({
      platform: 'instagram',
      comment_id: '17900000000000001',
      post_id: POST,
    });
    expect(JSON.stringify(stored)).not.toMatch(/WANT|someone|5550000000001/);
    const events = await rows<{ actor: string; payload: Record<string, unknown> }>(
      `SELECT actor, payload FROM events WHERE type = 'social.comment.received'`,
    );
    expect(events).toHaveLength(1);
    expect(events[0]!.actor).toBe('meta');
    expect(JSON.stringify(events[0]!.payload)).not.toMatch(/WANT|someone/);
  });

  it('corpo assinado fora do formato: 200 e um aviso de saúde por dia', async () => {
    expect((await deliver({ object: 'instagram' })).statusCode).toBe(200);
    expect((await deliver({ object: 'instagram', entry: 'x' })).statusCode).toBe(200);
    expect(
      await rows(
        `SELECT 1 FROM events WHERE type = 'health.degraded' AND payload->>'component' = 'meta-webhook'`,
      ),
    ).toHaveLength(1);
  });
});

describe('vigia, política e executor', () => {
  it('sem produto nada sai; ligar o post responde o atrasado; a política libera; o X3 manda UM direct com o link', async () => {
    expect(await runWatcher('social.comment.received')).toBe(0);
    const overview = await get(t, '/api/social', cookie);
    expect(overview.statusCode).toBe(200);
    expect(overview.json()).toMatchObject({
      keywords: ['i want'],
      unlinked: [{ platform: 'instagram', postId: POST, waiting: 1 }],
    });

    const productId = await seedProduct();
    const linked = await apiPost(
      t,
      '/api/social/links',
      { platform: 'instagram', postId: POST, productId },
      { cookie },
    );
    expect(linked.statusCode).toBe(200);
    expect(linked.json()).toMatchObject({
      willReply: 1,
      link: { productId, active: true, productLive: true },
    });

    expect(await runWatcher('social.post.linked')).toBe(1);
    expect(await runWatcher('social.post.linked')).toBe(0); // uma proposta por comentário
    const [proposalId] = await evaluateOpen();
    const status = await rows<{ status: string }>(`SELECT status FROM proposals WHERE id = $1`, [
      proposalId,
    ]);
    expect(status[0]!.status).toBe('allowed');
    expect(await rows(`SELECT 1 FROM approvals WHERE proposal_id = $1`, [proposalId])).toHaveLength(
      0,
    );

    const meta = createExecutorMetaSocial({ mode: 'fake' })!;
    const executor = new SocialReplyExecutor({
      pool: db.pool('executor_rw'),
      writer: meta.writer,
      policy,
      config: () => config,
      logger: log,
    });
    expect(await executor.run(proposalId!, null)).toEqual({ outcome: 'sent' });
    expect(meta.fake!.sent).toHaveLength(1);
    const sent = meta.fake!.sent[0]!;
    expect(sent.commentId).toBe('17900000000000001');
    expect(sent.text).toContain('Fridge Organizer');
    expect(sent.text).toMatch(
      /https:\/\/homefyshop\.online\/products\/fridge-organizer-[a-z0-9]+\?utm_source=instagram&utm_medium=social_dm&utm_campaign=comment_to_dm&utm_content=17890000000000111/,
    );

    const reply = await rows<{ mode: string; rollback_ref: string; source: string }>(
      `SELECT mode, rollback_ref, source FROM social_comment_replies`,
    );
    expect(reply).toEqual([
      { mode: 'fake', rollback_ref: expect.stringMatching(/^fake:meta:message:/), source: 'post' },
    ]);
    expect(await rows(`SELECT 1 FROM events WHERE type = 'social.comment.replied'`)).toHaveLength(
      1,
    );
    const action = await rows<{ status: string; rollback: Record<string, unknown> }>(
      `SELECT status, rollback FROM actions WHERE proposal_id = $1`,
      [proposalId],
    );
    expect(action[0]).toMatchObject({ status: 'succeeded', rollback: { kind: 'meta_message' } });

    // Repetir não envia de novo; o comentário respondido não ganha outra proposta.
    expect(await executor.run(proposalId!, null)).toEqual({ outcome: 'already_succeeded' });
    expect(meta.fake!.sent).toHaveLength(1);
    expect(await runWatcher('social.post.linked')).toBe(0);
  });

  it('produto fora do ar: o vigia não propõe nada (nenhum cartão para o dono)', async () => {
    const draft = await seedProduct('DRAFT');
    const post = '17890000000000222';
    expect(
      (await deliver(igComment('i want', { post, commentId: '17900000000000002' }))).statusCode,
    ).toBe(200);
    const linked = await apiPost(
      t,
      '/api/social/links',
      { platform: 'instagram', postId: post, productId: draft },
      { cookie },
    );
    expect(linked.json()).toMatchObject({ link: { productLive: false } });
    expect(await runWatcher('social.post.linked')).toBe(0);
  });

  it('desligar a ligação: comentários novos do post não recebem link', async () => {
    const productId = await seedProduct();
    const post = '17890000000000333';
    const linked = await apiPost(
      t,
      '/api/social/links',
      { platform: 'instagram', postId: post, productId },
      { cookie },
    );
    const linkId = (linked.json() as { link: { id: string } }).link.id;
    const off = await apiPost(t, `/api/social/links/${linkId}/deactivate`, {}, { cookie });
    expect(off.json()).toMatchObject({ active: false });
    expect(
      (await deliver(igComment('I want', { post, commentId: '17900000000000003' }))).statusCode,
    ).toBe(200);
    expect(await runWatcher('social.comment.received')).toBe(0);
  });
});
