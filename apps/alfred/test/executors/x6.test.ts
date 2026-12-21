/**
 * O X6, o comentário que vira DM (M15; ADR-073; T-1607), com Postgres de verdade, o motor de políticas decidindo e a Meta FALSA. Prova:
 *   - ligar um post só depois do cartão do dono (POL-SOCIAL-001, INV-002); a política roda de novo na execução (produto que saiu da loja
 *     no meio: nada é gravado); a ligação, o `social.post.linked` e o `rollback` saem juntos (INV-003, INV-009);
 *   - o comentário com a palavra num post ligado recebe UMA DM com o link aprovado e a resposta pública; repetir nunca manda outra;
 *   - as guardas de cada envio: sem ligação, fora da janela de 7 dias, teto do dia, sem credencial, Meta recusou; cada uma vira `skipped`
 *     com o motivo e o evento, e nenhuma DM sai (INV-011);
 *   - desligar é automático para o dono (POL-SOCIAL-002); depois dele, o comentário novo não recebe DM;
 *   - o kill switch no nível 2 segura a DM; um envio que caiu no meio nunca é repetido.
 */
import { uuidv7 } from '@homefy/core';
import { raiseKillswitch } from '@homefy/db';
import { createTestDatabase, type TestDatabase } from '@homefy/db/testing';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { createFakeMetaSocialMediaLookup } from '../../src/connectors/meta-social/media';
import {
  createFakeMetaSocialWriter,
  MetaSocialWriteError,
} from '../../src/connectors/meta-social/writer';
import { DM_ROLLBACK_REF, X6Executor } from '../../src/executors/x6-social';
import type { JobQueue } from '../../src/lib/queue';
import { PolicyEngine } from '../../src/policy/engine';
import { loadPolicyConfig } from '../../src/policy/loader';
import { loadSocialConfig, type SocialConfig } from '../../src/social/config';
import { X6_QUEUE } from '../../src/social/queues';
import { captureLogger } from '../helpers';

const policy = loadPolicyConfig();
const baseConfig = loadSocialConfig();
const LINK =
  'https://homefyshop.online/products/browfy-brow-stamp?utm_source=instagram&utm_content=browfy_001';

let db: TestDatabase;
let engine: PolicyEngine;
beforeEach(async () => {
  db = await createTestDatabase();
  engine = new PolicyEngine({ pool: db.pool('api_rw'), config: policy });
});
afterEach(async () => {
  await db.close();
});

type Writer = ReturnType<typeof createFakeMetaSocialWriter>;
type Lookup = ReturnType<typeof createFakeMetaSocialMediaLookup>;
function x6(
  options: { writer?: Writer | null; lookup?: Lookup | null; config?: Partial<SocialConfig> } = {},
): {
  executor: X6Executor;
  writer: Writer | null;
} {
  const writer = options.writer === undefined ? createFakeMetaSocialWriter() : options.writer;
  return {
    writer,
    executor: new X6Executor({
      pool: db.pool('executor_rw'),
      writer,
      lookup: options.lookup === undefined ? null : options.lookup,
      policy,
      social: { ...baseConfig, ...options.config },
      ownerTimeZone: 'Europe/Lisbon',
      logger: captureLogger(),
    }),
  };
}

async function product(): Promise<string> {
  const id = uuidv7();
  await db.admin.query(
    `INSERT INTO products (id, title, stage, shopify_gid, shopify_status, handle, has_html)
     VALUES ($1, 'Browfy Brow Stamp', 'INTAKE'::product_stage, $2, 'ACTIVE', 'browfy-brow-stamp', false)`,
    [id, `gid://shopify/Product/${8_000_000 + Math.floor(Math.random() * 1_000_000)}`],
  );
  return id;
}

/** A proposta como a rota a abre (origem `operator`). */
async function propose(
  actionType: 'social.link_post' | 'social.unlink_post',
  postId: string | { shortcode: string },
  payload: unknown,
): Promise<string> {
  const id = uuidv7();
  await db.pool('api_rw').query(
    `INSERT INTO proposals (id, proposed_by, action_type, target, payload, rationale, risk, money_at_risk_cents, expires_at)
     VALUES ($1, 'operator', $2, $3::jsonb, $4::jsonb, 'r', 'low', 0, now() + interval '7 days')`,
    [
      id,
      actionType,
      JSON.stringify(
        typeof postId === 'string'
          ? { type: 'social_post', platform: 'instagram', postId }
          : { type: 'social_post', platform: 'instagram', shortcode: postId.shortcode },
      ),
      JSON.stringify(payload),
    ],
  );
  return id;
}

async function approve(proposalId: string): Promise<void> {
  const evaluated = await engine.evaluateProposal(proposalId);
  if (!evaluated.evaluated || evaluated.shortCode === null) {
    throw new Error(`esperava um cartão, veio ${JSON.stringify(evaluated)}`);
  }
  expect(evaluated.status).toBe('awaiting_approval');
  const decided = await engine.decide({
    shortCode: evaluated.shortCode,
    decision: 'approve',
    note: '',
    via: 'jarvis',
    strong: true,
  });
  expect(decided.outcome).toBe('approved');
}

/** Liga o post pelo caminho inteiro (cartão aprovado + X6) e devolve o id da ligação. */
async function linked(executor: X6Executor, postId: string): Promise<string> {
  const productId = await product();
  const proposalId = await propose('social.link_post', postId, {
    productId,
    link: LINK,
    postUrl: null,
  });
  await approve(proposalId);
  expect(await executor.run(proposalId, null)).toMatchObject({ outcome: 'succeeded' });
  const { rows } = await db.admin.query<{ id: string }>(
    `SELECT id FROM social_post_links WHERE proposal_id = $1`,
    [proposalId],
  );
  return rows[0]!.id;
}

let counter = 0;
async function comment(
  postId: string,
  over: { matched?: boolean; ageDays?: number } = {},
): Promise<{ platform: 'instagram'; commentId: string }> {
  const commentId = `17800${String(Date.now()).slice(-9)}${String((counter += 1)).padStart(3, '0')}`;
  await db.pool('api_rw').query(
    `INSERT INTO social_comments (platform, comment_id, post_id, commenter_hash, matched, commented_at)
     VALUES ('instagram', $1, $2, $3, $4, now() - make_interval(days => $5))`,
    [commentId, postId, `h:${'b'.repeat(64)}`, over.matched ?? true, over.ageDays ?? 0],
  );
  return { platform: 'instagram', commentId };
}

const message = async (commentId: string) =>
  (
    await db.admin.query<Record<string, unknown>>(
      `SELECT status, skip_reason, mode, dm_ref, reply_id, rollback_ref, link_id FROM social_messages WHERE comment_id = $1`,
      [commentId],
    )
  ).rows;
const events = (type: string) =>
  db.admin
    .query<{ payload: Record<string, unknown>; actor: string }>(
      `SELECT payload, actor FROM events WHERE type = $1 ORDER BY seq`,
      [type],
    )
    .then((r) => r.rows);

describe('ligar e desligar um post (POL-SOCIAL-001/002)', () => {
  it('sem o cartão aprovado nada é gravado; aprovado, a ligação, o evento e o rollback saem juntos; repetir não duplica', async () => {
    const { executor } = x6();
    const productId = await product();
    const proposalId = await propose('social.link_post', '17900000000000001', {
      productId,
      link: LINK,
      postUrl: null,
    });
    expect(await executor.run(proposalId, null)).toEqual({
      outcome: 'ignored',
      reason: 'not_released',
    });
    await approve(proposalId);
    const done = await executor.run(proposalId, null);
    expect(done).toMatchObject({ outcome: 'succeeded' });

    const { rows } = await db.admin.query(
      `SELECT platform, post_id, product_id, link, unlinked_at FROM social_post_links WHERE proposal_id = $1`,
      [proposalId],
    );
    expect(rows).toEqual([
      {
        platform: 'instagram',
        post_id: '17900000000000001',
        product_id: productId,
        link: LINK,
        unlinked_at: null,
      },
    ]);
    const linkedEvents = await events('social.post.linked');
    expect(linkedEvents).toHaveLength(1);
    expect(linkedEvents[0]).toMatchObject({
      actor: 'executor:X6',
      payload: { proposalId, productId },
    });
    const action = await db.admin.query(
      `SELECT executor, status, rollback ->> 'kind' AS kind FROM actions WHERE proposal_id = $1`,
      [proposalId],
    );
    expect(action.rows[0]).toEqual({
      executor: 'X6',
      status: 'succeeded',
      kind: 'social.unlink_post',
    });
    expect(await executor.run(proposalId, null)).toEqual({
      outcome: 'ignored',
      reason: 'already_succeeded',
    });
  });

  it('o produto saiu da loja entre o cartão e a execução: a política de agora recusa e nada é gravado (INV-002)', async () => {
    const { executor } = x6();
    const productId = await product();
    const proposalId = await propose('social.link_post', '17900000000000002', {
      productId,
      link: LINK,
      postUrl: null,
    });
    await approve(proposalId);
    await db.admin.query(`UPDATE products SET shopify_status = 'DRAFT' WHERE id = $1`, [productId]);
    expect(await executor.run(proposalId, null)).toMatchObject({ outcome: 'failed' });
    expect(
      (await db.admin.query(`SELECT 1 FROM social_post_links WHERE proposal_id = $1`, [proposalId]))
        .rowCount,
    ).toBe(0);
    const action = await db.admin.query<{ status: string; error: string }>(
      `SELECT status, error FROM actions WHERE proposal_id = $1`,
      [proposalId],
    );
    expect(action.rows[0]?.status).toBe('failed');
    expect(action.rows[0]?.error).toContain('Nada foi gravado');
  });

  it('desligar é automático para o dono; depois dele, o comentário novo não recebe DM', async () => {
    const { executor, writer } = x6();
    const postId = '17900000000000003';
    const linkId = await linked(executor, postId);
    const unlink = await propose('social.unlink_post', postId, { linkId });
    const evaluated = await engine.evaluateProposal(unlink);
    expect(evaluated).toMatchObject({ decision: 'ALLOW', status: 'allowed' });
    expect(await executor.run(unlink, null)).toMatchObject({ outcome: 'succeeded' });
    const { rows } = await db.admin.query<{ unlinked_at: Date | null; unlink_proposal_id: string }>(
      `SELECT unlinked_at, unlink_proposal_id FROM social_post_links WHERE id = $1`,
      [linkId],
    );
    expect(rows[0]?.unlinked_at).not.toBeNull();
    expect(rows[0]?.unlink_proposal_id).toBe(unlink);
    expect(await events('social.post.unlinked')).toHaveLength(1);

    const c = await comment(postId);
    expect(await executor.handleComment(c)).toMatchObject({
      outcome: 'skipped',
      reason: 'no_link',
    });
    expect(writer?.dms).toHaveLength(0);
  });
});

describe('Reel colado só pelo link: o X6 acha o id na conta (G-243)', () => {
  const action = async (proposalId: string) =>
    (
      await db.admin.query<{ status: string; error: string | null; code: string | null }>(
        `SELECT status, error, response ->> 'failureCode' AS code FROM actions WHERE proposal_id = $1`,
        [proposalId],
      )
    ).rows[0];
  const linkOf = async (proposalId: string) =>
    (
      await db.admin.query<{ post_id: string }>(
        `SELECT post_id FROM social_post_links WHERE proposal_id = $1`,
        [proposalId],
      )
    ).rows;
  async function approvedByShortcode(shortcode: string): Promise<string> {
    const proposalId = await propose(
      'social.link_post',
      { shortcode },
      {
        productId: await product(),
        link: LINK,
        postUrl: `https://www.instagram.com/reel/${shortcode}/`,
      },
    );
    await approve(proposalId);
    return proposalId;
  }

  it('achou na lista: a ligação e o evento levam o id da Meta, não o código', async () => {
    const lookup = createFakeMetaSocialMediaLookup([
      { id: '17900000000000101', shortcode: 'DAbcOutro1' },
      { id: '17900000000000102', shortcode: 'DAbcReel_-2' },
    ]);
    const { executor } = x6({ lookup });
    const proposalId = await approvedByShortcode('DAbcReel_-2');
    expect(await executor.run(proposalId, null)).toMatchObject({ outcome: 'succeeded' });
    expect(await linkOf(proposalId)).toEqual([{ post_id: '17900000000000102' }]);
    const linkedEvents = await events('social.post.linked');
    expect(linkedEvents[0]?.payload).toMatchObject({ postId: '17900000000000102' });
  });

  it('não achou entre as N mais recentes: falha pedindo o id, nada é ligado', async () => {
    const lookup = createFakeMetaSocialMediaLookup([
      { id: '17900000000000103', shortcode: 'DAbcOutro3' },
      { id: '17900000000000104', shortcode: 'DAbcLonge4' },
    ]);
    // Teto de varredura 1: o Reel é o segundo da lista, então fica de fora.
    const { executor } = x6({ lookup, config: { resolve_scan_limit: 1 } });
    const proposalId = await approvedByShortcode('DAbcLonge4');
    expect(await executor.run(proposalId, null)).toMatchObject({ outcome: 'failed' });
    expect(await linkOf(proposalId)).toEqual([]);
    expect(await action(proposalId)).toMatchObject({ status: 'failed', code: 'post_not_found' });
    expect((await action(proposalId))?.error).toContain('cole o id do post');
    expect(await events('social.post.linked')).toHaveLength(0);
  });

  it('sem o token ou sem a conta do Instagram: falha com credential_missing, sem tocar a Meta', async () => {
    const { executor } = x6({ lookup: null });
    const proposalId = await approvedByShortcode('DAbcSemTok5');
    expect(await executor.run(proposalId, null)).toMatchObject({ outcome: 'failed' });
    expect(await action(proposalId)).toMatchObject({ code: 'credential_missing' });
    expect(await linkOf(proposalId)).toEqual([]);
  });

  it('o id achado já está ligado (pelo id, noutro cartão): falha com already_linked', async () => {
    const lookup = createFakeMetaSocialMediaLookup([
      { id: '17900000000000106', shortcode: 'DAbcJaLig6' },
    ]);
    const { executor } = x6({ lookup });
    await linked(executor, '17900000000000106');
    const proposalId = await approvedByShortcode('DAbcJaLig6');
    expect(await executor.run(proposalId, null)).toMatchObject({ outcome: 'failed' });
    expect(await action(proposalId)).toMatchObject({ code: 'already_linked' });
    expect(await linkOf(proposalId)).toEqual([]);
  });

  it('a Meta recusou a leitura: falha com meta_rejected, nada é ligado (INV-011)', async () => {
    const lookup = createFakeMetaSocialMediaLookup([
      { id: '17900000000000107', shortcode: 'DAbcRecus7' },
    ]);
    lookup.failNext = new MetaSocialWriteError('unauthorized', 403);
    const { executor } = x6({ lookup });
    const proposalId = await approvedByShortcode('DAbcRecus7');
    expect(await executor.run(proposalId, null)).toMatchObject({ outcome: 'failed' });
    expect(await action(proposalId)).toMatchObject({ code: 'meta_rejected' });
    expect(await linkOf(proposalId)).toEqual([]);
  });
});

describe('a DM de um comentário (X6)', () => {
  it('post ligado + palavra: UMA DM com o link aprovado e a resposta pública; repetir não manda outra', async () => {
    const { executor, writer } = x6();
    const postId = '17900000000000010';
    const linkId = await linked(executor, postId);
    const c = await comment(postId);

    const first = await executor.handleComment(c);
    expect(first).toMatchObject({ outcome: 'sent', replyId: '9000000001' });
    expect(writer?.dms).toEqual([
      { platform: 'instagram', commentId: c.commentId, text: `Here you go! 👉 ${LINK}` },
    ]);
    expect(writer?.replies).toEqual([
      { platform: 'instagram', commentId: c.commentId, text: 'Sent! Check your DMs 📩' },
    ]);
    expect(await message(c.commentId)).toEqual([
      {
        status: 'sent',
        skip_reason: null,
        mode: 'fake',
        dm_ref: 'fake_m_1',
        reply_id: '9000000001',
        rollback_ref: DM_ROLLBACK_REF,
        link_id: linkId,
      },
    ]);
    const sent = await events('social.dm.sent');
    expect(sent).toHaveLength(1);
    expect(sent[0]).toMatchObject({
      actor: 'executor:X6',
      payload: { commentId: c.commentId, linkId, mode: 'fake', rollbackRef: DM_ROLLBACK_REF },
    });
    const reply = await events('social.reply.posted');
    expect(reply[0]?.payload).toMatchObject({
      replyId: '9000000001',
      rollbackRef: '{"kind":"social.delete_reply","replyId":"9000000001"}',
    });

    expect(await executor.handleComment(c)).toEqual({ outcome: 'already_handled' });
    expect(writer?.dms).toHaveLength(1);
  });

  it('resposta pública desligada em social.yaml: só a DM', async () => {
    const { executor, writer } = x6({ config: { public_reply: { enabled: false, text: 'x' } } });
    const postId = '17900000000000011';
    await linked(executor, postId);
    expect(await executor.handleComment(await comment(postId))).toMatchObject({
      outcome: 'sent',
      replyId: null,
    });
    expect(writer?.replies).toHaveLength(0);
  });

  it('as guardas: sem ligação, fora da janela, teto do dia e sem credencial viram `skipped` com o motivo; nenhuma DM sai', async () => {
    const capped = x6({ config: { daily_dm_cap: 1 } });
    const postId = '17900000000000012';
    await linked(capped.executor, postId);

    const noLink = await comment('17900000000000999');
    expect(await capped.executor.handleComment(noLink)).toMatchObject({ reason: 'no_link' });

    const old = await comment(postId, { ageDays: 8 });
    expect(await capped.executor.handleComment(old)).toMatchObject({ reason: 'too_old' });

    expect(await capped.executor.handleComment(await comment(postId))).toMatchObject({
      outcome: 'sent',
    });
    const over = await comment(postId);
    expect(await capped.executor.handleComment(over)).toMatchObject({ reason: 'daily_cap' });
    expect(capped.writer?.dms).toHaveLength(1);

    const noCredential = await comment(postId);
    // Outro executor sem credencial; o teto do primeiro não vale para ele.
    const offExecutor = new X6Executor({
      pool: db.pool('executor_rw'),
      writer: null,
      policy,
      social: baseConfig,
      ownerTimeZone: 'Europe/Lisbon',
    });
    expect(await offExecutor.handleComment(noCredential)).toMatchObject({
      reason: 'credential_missing',
    });

    const skipped = await events('social.dm.skipped');
    expect(skipped.map((e) => e.payload['reason'])).toEqual([
      'no_link',
      'too_old',
      'daily_cap',
      'credential_missing',
    ]);
    expect((await message(noLink.commentId))[0]).toMatchObject({
      status: 'skipped',
      skip_reason: 'no_link',
      link_id: null,
    });
  });

  it('a Meta recusou: `skipped` com `meta_rejected`, sem nova tentativa (INV-011)', async () => {
    const { executor, writer } = x6();
    const postId = '17900000000000013';
    await linked(executor, postId);
    writer!.failNext = new MetaSocialWriteError('rejected', 400);
    const c = await comment(postId);
    expect(await executor.handleComment(c)).toMatchObject({
      outcome: 'skipped',
      reason: 'meta_rejected',
    });
    expect(await executor.handleComment(c)).toEqual({ outcome: 'already_handled' });
    expect(writer?.dms).toHaveLength(0);
  });

  it('comentário sem a palavra: nada', async () => {
    const { executor } = x6();
    const c = await comment('17900000000000014', { matched: false });
    expect(await executor.handleComment(c)).toEqual({ outcome: 'ignored' });
    expect(await message(c.commentId)).toHaveLength(0);
  });

  it('kill switch no nível 2: a DM não sai e nada é gravado', async () => {
    const { executor, writer } = x6();
    const postId = '17900000000000015';
    await linked(executor, postId);
    await raiseKillswitch(db.pool('api_rw'), {
      level: 2,
      reason: 'teste do X6',
      actor: 'operator',
    });
    const c = await comment(postId);
    expect(await executor.handleComment(c)).toEqual({ outcome: 'frozen' });
    expect(writer?.dms).toHaveLength(0);
    expect(await message(c.commentId)).toHaveLength(0);
  });

  it('um envio que caiu no meio (`sending` parado) nunca é repetido: vira `meta_unexpected`', async () => {
    const { executor, writer } = x6();
    const postId = '17900000000000016';
    const linkId = await linked(executor, postId);
    const c = await comment(postId);
    await db.admin.query(
      `INSERT INTO social_messages (id, platform, comment_id, link_id, status, created_at, updated_at)
       VALUES ($1, 'instagram', $2, $3, 'sending', now() - interval '10 minutes', now() - interval '10 minutes')`,
      [uuidv7(), c.commentId, linkId],
    );
    expect(await executor.handleComment(c)).toMatchObject({
      outcome: 'skipped',
      reason: 'meta_unexpected',
    });
    expect(writer?.dms).toHaveLength(0);
  });

  it('a varredura enfileira o comentário com a palavra que ficou sem linha', async () => {
    const { executor } = x6();
    const c = await comment('17900000000000017');
    await comment('17900000000000017', { matched: false });
    const sent: { queue: string; data: unknown; key: string | undefined }[] = [];
    const jobs = {
      send: (queue: string, data: object, options?: { singletonKey?: string }) => {
        sent.push({ queue, data, key: options?.singletonKey });
        return Promise.resolve('job');
      },
    } as unknown as JobQueue;
    expect(await executor.sweepComments(jobs)).toBe(1);
    expect(sent).toEqual([
      {
        queue: X6_QUEUE,
        data: { platform: 'instagram', commentId: c.commentId },
        key: `instagram:${c.commentId}`,
      },
    ]);
  });
});
