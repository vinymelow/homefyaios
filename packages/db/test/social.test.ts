/**
 * O que o banco impõe para o comentário que vira DM (M15; migração 0048; ADR-073):
 *   INV-001  só a API grava comentário (o webhook); só o executor grava ligação e DM; os agentes não leem comentário nem DM (INV-004);
 *   INV-009  comentário é só-acréscimo; ligação só se desliga uma vez; DM só anda para a frente e nunca se apaga (INV-006);
 *   uma ligação ATIVA por post e UMA DM por comentário, para sempre (ADR-073 ponto 4);
 *   o X6 (`executor:X6`) assina eventos e ações; a API abre do cofre só o que confere o webhook.
 */
import { uuidv7 } from '@homefy/core';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { dbError, expectDenied, seedProposal } from './helpers';
import { createTestDatabase, type TestDatabase } from '../src/testing/harness';

let db: TestDatabase;
let productId: string;
beforeAll(async () => {
  db = await createTestDatabase();
  productId = uuidv7();
  await db.admin.query(
    `INSERT INTO products (id, title, stage, handle) VALUES ($1, 'Browfy', 'STAGED', 'browfy')`,
    [productId],
  );
});
afterAll(async () => {
  await db.close();
});

const api = () => db.pool('api_rw');
const executor = () => db.pool('executor_rw');
const HASH = `h:${'a'.repeat(64)}`;
const LINK = 'https://homefyshop.online/products/browfy?utm_content=browfy_001';

let nextId = 17_000_000_000_000_000n;
const metaId = (): string => String(++nextId);

async function link(postId: string): Promise<{ id: string; proposalId: string }> {
  const proposalId = await seedProposal(api(), { id: uuidv7(), actionType: 'social.link_post' });
  const id = uuidv7();
  await executor().query(
    `INSERT INTO social_post_links (id, platform, post_id, product_id, link, proposal_id)
     VALUES ($1, 'instagram', $2, $3, $4, $5)`,
    [id, postId, productId, LINK, proposalId],
  );
  return { id, proposalId };
}

async function comment(postId: string, matched = true): Promise<string> {
  const commentId = metaId();
  await api().query(
    `INSERT INTO social_comments (platform, comment_id, post_id, commenter_hash, matched, commented_at)
     VALUES ('instagram', $1, $2, $3, $4, now())`,
    [commentId, postId, HASH, matched],
  );
  return commentId;
}

describe('quem grava e quem lê', () => {
  it('a API grava o comentário; o executor e o agendador leem; os agentes nem leem', async () => {
    const commentId = await comment(metaId());
    for (const role of ['api_rw', 'executor_rw', 'scheduler_rw'] as const) {
      const { rows } = await db
        .pool(role)
        .query(`SELECT matched FROM social_comments WHERE comment_id = $1`, [commentId]);
      expect(rows).toHaveLength(1);
    }
    await expectDenied(db.pool('agents_rw').query(`SELECT 1 FROM social_comments`));
    await expectDenied(db.pool('agents_rw').query(`SELECT 1 FROM social_messages`));
    await expectDenied(
      executor().query(
        `INSERT INTO social_comments (platform, comment_id, post_id, commenter_hash, matched, commented_at)
         VALUES ('instagram', $1, '1', $2, true, now())`,
        [metaId(), HASH],
      ),
    );
  });

  it('só o executor grava a ligação e a DM; a API só lê', async () => {
    const postId = metaId();
    const { id } = await link(postId);
    const { rows } = await api().query(`SELECT link FROM social_post_links WHERE id = $1`, [id]);
    expect(rows[0]).toEqual({ link: LINK });
    const proposalId = await seedProposal(api(), { id: uuidv7(), actionType: 'social.link_post' });
    await expectDenied(
      api().query(
        `INSERT INTO social_post_links (id, platform, post_id, product_id, link, proposal_id)
         VALUES ($1, 'instagram', $2, $3, $4, $5)`,
        [uuidv7(), metaId(), productId, LINK, proposalId],
      ),
    );
    const commentId = await comment(postId);
    await expectDenied(
      api().query(
        `INSERT INTO social_messages (id, platform, comment_id, status) VALUES ($1, 'instagram', $2, 'sending')`,
        [uuidv7(), commentId],
      ),
    );
  });
});

describe('integridade', () => {
  it('o comentário é só-acréscimo e nunca guarda texto: só o hash na forma fechada', async () => {
    const commentId = await comment(metaId());
    expect(
      (
        await dbError(
          api().query(`UPDATE social_comments SET matched = false WHERE comment_id = $1`, [
            commentId,
          ]),
        )
      ).message,
    ).toMatch(/./);
    expect(
      (
        await dbError(
          api().query(
            `INSERT INTO social_comments (platform, comment_id, post_id, commenter_hash, matched, commented_at)
             VALUES ('instagram', $1, '1', '@fulana', true, now())`,
            [metaId()],
          ),
        )
      ).sqlstate,
    ).toBe('23514');
    const columns = await db.admin.query<{ column_name: string }>(
      `SELECT column_name FROM information_schema.columns WHERE table_name = 'social_comments'`,
    );
    expect(columns.rows.map((r) => r.column_name).sort()).toEqual([
      'comment_id',
      'commented_at',
      'commenter_hash',
      'matched',
      'platform',
      'post_id',
      'received_at',
    ]);
  });

  it('uma ligação ativa por post; desligar grava uma vez e libera ligar de novo', async () => {
    const postId = metaId();
    const first = await link(postId);
    expect((await dbError(link(postId))).sqlstate).toBe('23505');
    const unlink = await seedProposal(api(), { id: uuidv7(), actionType: 'social.unlink_post' });
    await executor().query(
      `UPDATE social_post_links SET unlinked_at = now(), unlink_proposal_id = $2 WHERE id = $1`,
      [first.id, unlink],
    );
    const again = await seedProposal(api(), { id: uuidv7(), actionType: 'social.unlink_post' });
    expect(
      (
        await dbError(
          executor().query(
            `UPDATE social_post_links SET unlinked_at = now(), unlink_proposal_id = $2 WHERE id = $1`,
            [first.id, again],
          ),
        )
      ).message,
    ).toContain('SOCIAL_LINK_IMMUTABLE');
    await expectDenied(
      executor().query(`UPDATE social_post_links SET link = $2 WHERE id = $1`, [first.id, LINK]),
    );
    await expectDenied(executor().query(`DELETE FROM social_post_links WHERE id = $1`, [first.id]));
    await link(postId); // o post pode ser ligado de novo depois de desligado
  });

  it('uma DM por comentário, para sempre; `sending` → `sent`, e depois só a resposta pública', async () => {
    const postId = metaId();
    const { id: linkId } = await link(postId);
    const commentId = await comment(postId);
    const messageId = uuidv7();
    await executor().query(
      `INSERT INTO social_messages (id, platform, comment_id, link_id, status) VALUES ($1, 'instagram', $2, $3, 'sending')`,
      [messageId, commentId, linkId],
    );
    expect(
      (
        await dbError(
          executor().query(
            `INSERT INTO social_messages (id, platform, comment_id, status) VALUES ($1, 'instagram', $2, 'sending')`,
            [uuidv7(), commentId],
          ),
        )
      ).sqlstate,
    ).toBe('23505');
    // `sent` sem o rollback_ref: recusado (INV-003).
    expect(
      (
        await dbError(
          executor().query(
            `UPDATE social_messages SET status = 'sent', mode = 'fake' WHERE id = $1`,
            [messageId],
          ),
        )
      ).sqlstate,
    ).toBe('23514');
    await executor().query(
      `UPDATE social_messages SET status = 'sent', mode = 'fake', dm_ref = 'm_1',
              rollback_ref = '{"kind":"none","reason":"dm_irreversivel"}', updated_at = now() WHERE id = $1`,
      [messageId],
    );
    await executor().query(`UPDATE social_messages SET reply_id = '1789' WHERE id = $1`, [
      messageId,
    ]);
    expect(
      (
        await dbError(
          executor().query(`UPDATE social_messages SET reply_id = '1790' WHERE id = $1`, [
            messageId,
          ]),
        )
      ).message,
    ).toContain('SOCIAL_MESSAGE_FINAL');
    expect(
      (
        await dbError(
          executor().query(`UPDATE social_messages SET status = 'sending' WHERE id = $1`, [
            messageId,
          ]),
        )
      ).message,
    ).toContain('SOCIAL_MESSAGE_FINAL');
    await expectDenied(executor().query(`DELETE FROM social_messages WHERE id = $1`, [messageId]));
  });

  it('a DM pulada exige o motivo e não volta', async () => {
    const commentId = await comment(metaId());
    const messageId = uuidv7();
    expect(
      (
        await dbError(
          executor().query(
            `INSERT INTO social_messages (id, platform, comment_id, status) VALUES ($1, 'instagram', $2, 'skipped')`,
            [messageId, commentId],
          ),
        )
      ).sqlstate,
    ).toBe('23514');
    await executor().query(
      `INSERT INTO social_messages (id, platform, comment_id, status, skip_reason) VALUES ($1, 'instagram', $2, 'skipped', 'no_link')`,
      [messageId, commentId],
    );
    expect(
      (
        await dbError(
          executor().query(`UPDATE social_messages SET status = 'sent' WHERE id = $1`, [messageId]),
        )
      ).message,
    ).toContain('SOCIAL_MESSAGE_FINAL');
  });
});

describe('o X6 e o cofre', () => {
  it('o executor assina como executor:X6; a API não', async () => {
    const payload = JSON.stringify({
      messageId: uuidv7(),
      commentId: '1',
      linkId: null,
      reason: 'no_link',
    });
    const sql = `SELECT out_inserted FROM append_event($1, 'social.dm.skipped', 'social_comment', '1', 'executor:X6', $2, NULL, NULL, $3::jsonb)`;
    const { rows } = await executor().query(sql, [uuidv7(), uuidv7(), payload]);
    expect(rows[0]).toEqual({ out_inserted: true });
    expect((await dbError(api().query(sql, [uuidv7(), uuidv7(), payload]))).message).toMatch(/./);
  });

  it('a API abre do cofre só o segredo do app e o token de verificação da Meta, nunca o token de envio', async () => {
    const { rows } = await db.admin.query<{ def: string }>(
      `SELECT pg_get_constraintdef(oid) AS def FROM pg_constraint WHERE conname = 'credential_api_reads_only_listed'`,
    );
    expect(rows[0]?.def).toContain('meta_social.app_secret');
    expect(rows[0]?.def).toContain('meta_social.verify_token');
    expect(rows[0]?.def).not.toContain('page_token_write');
  });
});
