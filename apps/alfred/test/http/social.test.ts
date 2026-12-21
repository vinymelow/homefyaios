/**
 * O comentário que vira DM na API (M15; ADR-073; T-1605, T-1606) contra o servidor REAL (`buildServer`) e o Postgres 17 real, como `api_rw`.
 *
 *   T-1605  o aperto de mão só ecoa o desafio com o token certo; assinatura errada (ou app não conectado) devolve 401 sem gravar nada; o mesmo
 *           comentário entregue duas vezes é uma linha, um evento e um job; só o que bate com a palavra vai à fila do X6;
 *   INV-004 o texto do comentário e quem comentou nunca são guardados nem registrados; comentário de outra conta é ignorado;
 *   INV-011 corpo fora do contrato vira aviso de saúde (200), nunca DM;
 *   T-1606  ligar abre UM cartão `social.link_post` com o link do catálogo; produto fora da loja e post já ligado são recusados; desligar cria
 *           `social.unlink_post`; a tela conta comentários, DMs e pulos por post.
 */
import { uuidv7 } from '@homefy/core';
import { installQueueSchema } from '@homefy/db';
import { createTestDatabase, type TestDatabase } from '@homefy/db/testing';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { signMetaBody } from '../../src/connectors/meta-social/webhook';
import { createRateLimiter } from '../../src/http/rate-limit';
import { PgBossQueue } from '../../src/lib/queue';
import { X6_QUEUE } from '../../src/social/queues';
import { SoftwareAuthenticator } from '../auth/authenticator';
import { apiPost, get, registerFirstPasskey } from '../auth/flows';
import { createTestApp, type TestApp } from './app';

const APP_SECRET = 'testappsecret0123456789abcdef';
const VERIFY_TOKEN = 'verify-token-0123456789';
const PAGE_ID = '100000000000001';
const IG_ID = '178400000000001';
const META = { appSecret: APP_SECRET, verifyToken: VERIFY_TOKEN, pageId: PAGE_ID, igUserId: IG_ID };
const SECRET_TEXT = 'I WANT pls zz-secret-marker';

let db: TestDatabase;
let queue: PgBossQueue;
let t: TestApp;
let off: TestApp;
let cookie: string;
let counter = 0;
const nextId = (): string =>
  `1780000${String(Date.now()).slice(-8)}${String((counter += 1)).padStart(3, '0')}`;

beforeAll(async () => {
  db = await createTestDatabase();
  await installQueueSchema(db.admin, { queues: [{ name: X6_QUEUE, policy: 'short' }] });
  queue = new PgBossQueue({ pool: db.pool('api_rw') });
  await queue.start();
  t = await createTestApp({
    db,
    config: { metaSocial: META },
    extra: { jobs: queue, metaSocialLimiter: createRateLimiter({ windowMs: 60_000, max: 10_000 }) },
  });
  const phone = new SoftwareAuthenticator({
    rpId: t.config.webauthn.rpId,
    origin: t.config.jarvisOrigin,
  });
  cookie = (await registerFirstPasskey(t, phone)).cookie;
  off = await createTestApp({ db, config: { metaSocial: null } });
});
afterAll(async () => {
  await off.close();
  await t.close();
  await queue.stop();
  await db.close();
});

const rows = async <R extends object = Record<string, unknown>>(
  sql: string,
  params: unknown[] = [],
) => (await db.admin.query<R>(sql, params)).rows;

function igBody(
  comment: { id: string; text: string; media?: string; from?: string },
  account = IG_ID,
) {
  return {
    object: 'instagram',
    entry: [
      {
        id: account,
        time: Math.floor(Date.now() / 1000),
        changes: [
          {
            field: 'comments',
            value: {
              id: comment.id,
              text: comment.text,
              from: { id: comment.from ?? '555000111' },
              media: { id: comment.media ?? '17900000000000001' },
            },
          },
        ],
      },
    ],
  };
}

function deliver(
  app: TestApp,
  body: unknown,
  options: { secret?: string | null; raw?: string } = {},
) {
  const raw = options.raw ?? JSON.stringify(body);
  const headers: Record<string, string> = { 'content-type': 'application/json' };
  const secret = options.secret === undefined ? APP_SECRET : options.secret;
  if (secret !== null) headers['x-hub-signature-256'] = signMetaBody(Buffer.from(raw), secret);
  return app.app.inject({ method: 'POST', url: '/webhooks/meta/social', headers, payload: raw });
}

describe('GET /webhooks/meta/social (aperto de mão)', () => {
  const url = (token: string, challenge = '1158201444') =>
    `/webhooks/meta/social?hub.mode=subscribe&hub.verify_token=${token}&hub.challenge=${challenge}`;

  it('ecoa o desafio só com o token certo', async () => {
    const ok = await t.app.inject({ method: 'GET', url: url(VERIFY_TOKEN) });
    expect(ok.statusCode).toBe(200);
    expect(ok.body).toBe('1158201444');
    expect(
      (await t.app.inject({ method: 'GET', url: url('wrong-token-0123456789') })).statusCode,
    ).toBe(403);
    // Desafio com o que um navegador interpretaria: não volta.
    expect(
      (await t.app.inject({ method: 'GET', url: url(VERIFY_TOKEN, '%3Cscript%3E') })).statusCode,
    ).toBe(403);
  });

  it('sem o app conectado, recusa', async () => {
    expect((await off.app.inject({ method: 'GET', url: url(VERIFY_TOKEN) })).statusCode).toBe(403);
  });
});

describe('POST /webhooks/meta/social (T-1605)', () => {
  it('assinatura errada, ausente ou app não conectado: 401 e nada gravado', async () => {
    const id = nextId();
    const body = igBody({ id, text: 'I WANT' });
    expect((await deliver(t, body, { secret: 'outrosegredo0123456789' })).statusCode).toBe(401);
    expect((await deliver(t, body, { secret: null })).statusCode).toBe(401);
    expect((await deliver(off, body)).statusCode).toBe(401);
    expect(await rows(`SELECT 1 FROM social_comments WHERE comment_id = $1`, [id])).toHaveLength(0);
  });

  it('o comentário com a palavra vira linha, evento e job; reentregue, continua um só', async () => {
    const id = nextId();
    const body = igBody({ id, text: SECRET_TEXT.replace(' pls zz-secret-marker', '') });
    const first = await deliver(t, body);
    expect(first.statusCode).toBe(200);
    expect(first.json()).toEqual({ received: 1, matched: 1, duplicates: 0, ignored: 0 });
    const again = await deliver(t, body);
    expect(again.json()).toEqual({ received: 0, matched: 0, duplicates: 1, ignored: 0 });

    const stored = await rows<{ matched: boolean; commenter_hash: string; post_id: string }>(
      `SELECT matched, commenter_hash, post_id FROM social_comments WHERE platform = 'instagram' AND comment_id = $1`,
      [id],
    );
    expect(stored).toHaveLength(1);
    expect(stored[0]).toMatchObject({ matched: true, post_id: '17900000000000001' });
    expect(stored[0]?.commenter_hash).toMatch(/^h:[0-9a-f]{64}$/);
    const events = await rows<{ actor: string; payload: unknown }>(
      `SELECT actor, payload FROM events WHERE type = 'social.comment.received' AND subject_id = $1`,
      [`instagram:${id}`],
    );
    expect(events).toEqual([
      {
        actor: 'meta',
        payload: {
          platform: 'instagram',
          postId: '17900000000000001',
          commentId: id,
          matched: true,
        },
      },
    ]);
    const queued = await rows<{ data: unknown }>(
      `SELECT data FROM pgboss.job WHERE name = $1 AND data ->> 'commentId' = $2`,
      [X6_QUEUE, id],
    );
    expect(queued).toEqual([{ data: { platform: 'instagram', commentId: id } }]);
  });

  it('o texto do comentário e quem comentou nunca vão ao banco nem ao log (INV-004)', async () => {
    const id = nextId();
    const from = '999888777666';
    await deliver(t, igBody({ id, text: SECRET_TEXT, from }));
    const dump = JSON.stringify(
      await rows(
        `SELECT row_to_json(c)::text AS r FROM social_comments c WHERE comment_id = $1
         UNION ALL SELECT payload::text FROM events WHERE subject_id = $2`,
        [id, `instagram:${id}`],
      ),
    );
    expect(dump).not.toContain('zz-secret-marker');
    expect(dump).not.toContain(from);
    expect(t.log.text()).not.toContain('zz-secret-marker');
    expect(t.log.text()).not.toContain(from);
  });

  it('comentário sem a palavra fica registrado, sem job', async () => {
    const id = nextId();
    expect((await deliver(t, igBody({ id, text: 'love it' }))).json()).toMatchObject({
      received: 1,
      matched: 0,
    });
    expect(
      await rows(`SELECT 1 FROM pgboss.job WHERE name = $1 AND data ->> 'commentId' = $2`, [
        X6_QUEUE,
        id,
      ]),
    ).toHaveLength(0);
  });

  it('comentário de outra conta é ignorado; o da própria conta também (a nossa resposta não dispara DM)', async () => {
    const other = nextId();
    expect(
      (await deliver(t, igBody({ id: other, text: 'I WANT' }, '178499999999999'))).json(),
    ).toMatchObject({
      received: 0,
      ignored: 1,
    });
    const own = nextId();
    expect(
      (await deliver(t, igBody({ id: own, text: 'I WANT', from: IG_ID }))).json(),
    ).toMatchObject({ received: 0 });
    expect(
      await rows(`SELECT 1 FROM social_comments WHERE comment_id = ANY($1)`, [[other, own]]),
    ).toHaveLength(0);
  });

  it('o comentário da Página (feed) também entra', async () => {
    const id = `${PAGE_ID}_${nextId()}`;
    const body = {
      object: 'page',
      entry: [
        {
          id: PAGE_ID,
          time: Math.floor(Date.now() / 1000),
          changes: [
            {
              field: 'feed',
              value: {
                item: 'comment',
                verb: 'add',
                comment_id: id,
                post_id: `${PAGE_ID}_222`,
                message: 'i want it!!',
                from: { id: '444' },
                created_time: Math.floor(Date.now() / 1000),
              },
            },
          ],
        },
      ],
    };
    expect((await deliver(t, body)).json()).toMatchObject({ received: 1, matched: 1 });
  });

  it('corpo fora do contrato: 200 e um aviso de saúde, nada gravado (INV-011)', async () => {
    const res = await deliver(t, { object: 'whatsapp', entry: 'x' });
    expect(res.statusCode).toBe(200);
    expect(res.json()).toMatchObject({ skipped: 'malformed' });
    const res2 = await deliver(t, null, { raw: '{not json' });
    expect(res2.json()).toMatchObject({ skipped: 'malformed' });
    const health = await rows(
      `SELECT 1 FROM events WHERE type = 'health.degraded' AND subject_id = 'meta-social-webhook'`,
    );
    expect(health).toHaveLength(1); // um por dia
  });
});

describe('/api/social (T-1606)', () => {
  async function product(
    over: { status?: string | null; handle?: string | null } = {},
  ): Promise<string> {
    const id = uuidv7();
    await db.admin.query(
      `INSERT INTO products (id, title, stage, shopify_gid, shopify_status, handle, has_html)
       VALUES ($1, 'Browfy Brow Stamp', 'INTAKE'::product_stage, $2, $3, $4, false)`,
      [
        id,
        `gid://shopify/Product/${8_000_000 + Math.floor(Math.random() * 1_000_000)}`,
        over.status === undefined ? 'ACTIVE' : over.status,
        over.handle === undefined ? 'browfy-brow-stamp' : over.handle,
      ],
    );
    return id;
  }

  it('sem sessão: 401', async () => {
    const res = await apiPost(t, '/api/social/links', {
      platform: 'instagram',
      postId: '17900000000000100',
      productId: uuidv7(),
    });
    expect(res.statusCode).toBe(401);
  });

  it('ligar abre UM cartão com o link do catálogo e a UTM do calendário; pedir de novo devolve o mesmo', async () => {
    const productId = await product();
    const body = {
      platform: 'instagram',
      postId: '17900000000000101',
      productId,
      utmContent: 'browfy_001',
    };
    const first = await apiPost(t, '/api/social/links', body, { cookie });
    expect(first.statusCode).toBe(201);
    const { proposalId } = first.json<{ proposalId: string }>();
    const again = await apiPost(t, '/api/social/links', body, { cookie });
    expect(again.statusCode).toBe(200);
    expect(again.json()).toEqual({ proposalId });

    const [proposal] = await rows<{
      proposed_by: string;
      target: unknown;
      payload: { link: string };
      status: string;
    }>(`SELECT proposed_by, target, payload, status FROM proposals WHERE id = $1`, [proposalId]);
    expect(proposal).toMatchObject({
      proposed_by: 'operator',
      target: { type: 'social_post', platform: 'instagram', postId: '17900000000000101' },
      status: 'pending_policy',
    });
    expect(proposal?.payload.link).toBe(
      'https://homefyshop.online/products/browfy-brow-stamp?utm_source=instagram&utm_medium=organic&utm_campaign=reels_i_want&utm_content=browfy_001',
    );
    expect(
      await rows(`SELECT 1 FROM events WHERE type = 'proposal.created' AND subject_id = $1`, [
        proposalId,
      ]),
    ).toHaveLength(1);
  });

  it('Reel colado só pelo link (G-243): o cartão leva o código, o texto diz que o id é achado na aprovação; repetir devolve o mesmo', async () => {
    const productId = await product();
    const body = {
      platform: 'instagram',
      shortcode: 'DAbcReel_-9',
      productId,
      utmContent: 'browfy_001',
      postUrl: 'https://www.instagram.com/reel/DAbcReel_-9/',
    };
    const first = await apiPost(t, '/api/social/links', body, { cookie });
    expect(first.statusCode).toBe(201);
    const { proposalId } = first.json<{ proposalId: string }>();
    expect((await apiPost(t, '/api/social/links', body, { cookie })).json()).toEqual({
      proposalId,
    });
    const [proposal] = await rows<{ target: unknown; rationale: string }>(
      `SELECT target, rationale FROM proposals WHERE id = $1`,
      [proposalId],
    );
    expect(proposal?.target).toEqual({
      type: 'social_post',
      platform: 'instagram',
      shortcode: 'DAbcReel_-9',
    });
    expect(proposal?.rationale).toContain('acha o id na conta quando você aprovar');
  });

  it('o pedido diz o id OU o código, nunca os dois nem nenhum; código só no Instagram: 400', async () => {
    const productId = await product();
    for (const body of [
      { platform: 'instagram', productId },
      { platform: 'instagram', postId: '17900000000000110', shortcode: 'DAbcReel01', productId },
      { platform: 'facebook', shortcode: 'DAbcReel01', productId },
      { platform: 'instagram', shortcode: 'ab c', productId },
    ]) {
      const res = await apiPost(t, '/api/social/links', body, { cookie });
      expect(res.statusCode, JSON.stringify(body)).toBe(400);
    }
  });

  it('produto fora da loja ou sem endereço: 409; produto que não existe: 404', async () => {
    for (const over of [{ status: 'DRAFT' }, { handle: null }]) {
      const res = await apiPost(
        t,
        '/api/social/links',
        { platform: 'instagram', postId: '17900000000000102', productId: await product(over) },
        { cookie },
      );
      expect(res.statusCode).toBe(409);
      expect(res.json()).toMatchObject({ code: 'social.product_not_live' });
    }
    const missing = await apiPost(
      t,
      '/api/social/links',
      { platform: 'instagram', postId: '17900000000000102', productId: uuidv7() },
      { cookie },
    );
    expect(missing.statusCode).toBe(404);
  });

  it('post já ligado: 409; desligar cria `social.unlink_post`; a tela conta comentários, DMs e pulos', async () => {
    const productId = await product();
    const postId = '17900000000000103';
    const linkProposal = uuidv7();
    await db.admin.query(
      `INSERT INTO proposals (id, proposed_by, action_type, target, payload, rationale, risk, money_at_risk_cents, expires_at)
       VALUES ($1, 'operator', 'social.link_post', $2::jsonb, $3::jsonb, 'x', 'low', 0, now() + interval '1 day')`,
      [
        linkProposal,
        JSON.stringify({ type: 'social_post', platform: 'instagram', postId }),
        JSON.stringify({
          productId,
          link: 'https://homefyshop.online/products/browfy-brow-stamp',
          postUrl: null,
        }),
      ],
    );
    const linkId = uuidv7();
    await db.admin.query(
      `INSERT INTO social_post_links (id, platform, post_id, product_id, link, proposal_id, linked_at)
       VALUES ($1, 'instagram', $2, $3, 'https://homefyshop.online/products/browfy-brow-stamp', $4, now() - interval '1 hour')`,
      [linkId, postId, productId, linkProposal],
    );
    for (const [i, status, reason] of [
      [1, 'sent', null],
      [2, 'skipped', 'daily_cap'],
      [3, 'skipped', 'too_old'],
    ] as const) {
      const commentId = `17800000000099${String(i)}`;
      await db.admin.query(
        `INSERT INTO social_comments (platform, comment_id, post_id, commenter_hash, matched, commented_at)
         VALUES ('instagram', $1, $2, $3, true, now())`,
        [commentId, postId, `h:${'a'.repeat(64)}`],
      );
      await db.admin.query(
        `INSERT INTO social_messages (id, platform, comment_id, link_id, status, skip_reason, mode, rollback_ref)
         VALUES ($1, 'instagram', $2, $3, $4, $5, $6, $7)`,
        [
          uuidv7(),
          commentId,
          linkId,
          status,
          reason,
          status === 'sent' ? 'fake' : null,
          status === 'sent' ? '{"kind":"none","reason":"dm_irreversivel"}' : null,
        ],
      );
    }

    const dup = await apiPost(
      t,
      '/api/social/links',
      { platform: 'instagram', postId, productId },
      { cookie },
    );
    expect(dup.statusCode).toBe(409);
    expect(dup.json()).toMatchObject({ code: 'social.post_already_linked' });

    const view = await get(t, '/api/social/posts', cookie);
    expect(view.statusCode).toBe(200);
    const body = view.json<{ posts: { linkId: string }[]; sentToday: number; dailyCap: number }>();
    expect(body.dailyCap).toBe(200);
    expect(body.sentToday).toBeGreaterThanOrEqual(1);
    expect(body.posts.find((p) => p.linkId === linkId)).toMatchObject({
      productTitle: 'Browfy Brow Stamp',
      matched: 3,
      sent: 1,
      skipped: 2,
      skippedBy: { daily_cap: 1, too_old: 1 },
      unlinkedAt: null,
    });

    const unlink = await apiPost(t, `/api/social/links/${linkId}/unlink`, {}, { cookie });
    expect(unlink.statusCode).toBe(201);
    const { proposalId } = unlink.json<{ proposalId: string }>();
    const [proposal] = await rows(`SELECT action_type, payload FROM proposals WHERE id = $1`, [
      proposalId,
    ]);
    expect(proposal).toEqual({ action_type: 'social.unlink_post', payload: { linkId } });
    const again = await apiPost(t, `/api/social/links/${linkId}/unlink`, {}, { cookie });
    expect(again.json()).toEqual({ proposalId });
    expect(
      (await apiPost(t, `/api/social/links/${uuidv7()}/unlink`, {}, { cookie })).statusCode,
    ).toBe(404);
  });
});
