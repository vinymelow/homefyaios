/**
 * O anexo do dono na conversa (migração 0046; ADR-067; INV-001, INV-006, INV-009, INV-021):
 *   - só a API grava e lê (os outros papéis nem enxergam a tabela); ninguém atualiza nem apaga (o gatilho recusa até o dono do banco);
 *   - só a lista fechada de tipos, com o grupo certo (imagem/vídeo), o tamanho dito igual ao do conteúdo e um hash válido;
 *   - o mesmo conteúdo (`sha256`) é uma linha só;
 *   - a reversão da migração recusa se já há anexo guardado (nada se apaga).
 */
import { uuidv7 } from '@homefy/core';
import { createHash } from 'node:crypto';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { createTestDatabase, type TestDatabase } from '../src/testing/harness';
import { dbError, expectDenied } from './helpers';

let db: TestDatabase;
beforeAll(async () => {
  db = await createTestDatabase();
});
afterAll(async () => {
  await db.close();
});

const api = () => db.pool('api_rw');
const sha = (data: Buffer): string => createHash('sha256').update(data).digest('hex');

async function insert(
  over: { kind?: string; mime?: string; data?: Buffer; bytes?: number; sha256?: string } = {},
): Promise<string> {
  const id = uuidv7();
  const data = over.data ?? Buffer.from(`conteudo-${id}`);
  await api().query(
    `INSERT INTO owner_attachments (id, kind, mime, bytes, sha256, data) VALUES ($1, $2, $3, $4, $5, $6)`,
    [
      id,
      over.kind ?? 'image',
      over.mime ?? 'image/png',
      over.bytes ?? data.length,
      over.sha256 ?? sha(data),
      data,
    ],
  );
  return id;
}

describe('quem enxerga e quem escreve o anexo (INV-021)', () => {
  it('só a API grava e lê; os agentes só leem (ADR-068); executor e agendador nem enxergam a tabela', async () => {
    const id = await insert();
    const { rows } = await api().query('SELECT id FROM owner_attachments WHERE id = $1', [id]);
    expect(rows).toHaveLength(1);
    const read = await db
      .pool('agents_rw')
      .query('SELECT id FROM owner_attachments WHERE id = $1', [id]);
    expect(read.rows).toHaveLength(1);
    for (const role of ['executor_rw', 'scheduler_rw'] as const) {
      await expectDenied(db.pool(role).query('SELECT count(*) FROM owner_attachments'));
    }
    for (const role of ['agents_rw', 'executor_rw', 'scheduler_rw'] as const) {
      await expectDenied(
        db
          .pool(role)
          .query(
            `INSERT INTO owner_attachments (id, kind, mime, bytes, sha256, data) VALUES ($1, 'image', 'image/png', 1, $2, $3)`,
            [uuidv7(), 'a'.repeat(64), Buffer.from('x')],
          ),
      );
    }
    await expectDenied(db.pool('agents_rw').query('DELETE FROM owner_attachments'));
    await expectDenied(db.pool('agents_rw').query('UPDATE owner_attachments SET bytes = bytes'));
  });
});

describe('só-acréscimo (INV-006)', () => {
  it('nem a API muda ou apaga um anexo', async () => {
    const id = await insert();
    await expectDenied(api().query('UPDATE owner_attachments SET kind = kind WHERE id = $1', [id]));
    await expectDenied(api().query('DELETE FROM owner_attachments WHERE id = $1', [id]));
  });

  it('nem o dono do banco: o gatilho recusa o UPDATE e o DELETE', async () => {
    const id = await insert();
    const owner = db.admin;
    expect(
      (await dbError(owner.query('UPDATE owner_attachments SET bytes = bytes WHERE id = $1', [id])))
        .message,
    ).toContain('OWNER_ATTACHMENT_IMMUTABLE');
    expect(
      (await dbError(owner.query('DELETE FROM owner_attachments WHERE id = $1', [id]))).message,
    ).toContain('OWNER_ATTACHMENT_IMMUTABLE');
  });
});

describe('a forma da linha', () => {
  it('aceita só a lista fechada de tipos, com o grupo certo', async () => {
    for (const [kind, mime] of [
      ['image', 'image/png'],
      ['image', 'image/jpeg'],
      ['image', 'image/webp'],
      ['image', 'image/gif'],
      ['video', 'video/mp4'],
      ['video', 'video/quicktime'],
      ['video', 'video/webm'],
    ] as const) {
      await insert({ kind, mime });
    }
    for (const [kind, mime] of [
      ['image', 'image/svg+xml'],
      ['image', 'image/heic'],
      ['video', 'video/x-msvideo'],
      ['video', 'video/x-matroska'],
      ['image', 'video/mp4'],
      ['video', 'image/png'],
    ] as const) {
      expect((await dbError(insert({ kind, mime }))).sqlstate, `${kind} ${mime}`).toBe('23514');
    }
  });

  it('o tamanho dito tem de ser o do conteúdo, e o hash tem de ser um sha256 em hexadecimal', async () => {
    expect((await dbError(insert({ bytes: 999 }))).sqlstate).toBe('23514');
    expect((await dbError(insert({ sha256: 'não-é-um-hash' }))).sqlstate).toBe('23514');
    expect((await dbError(insert({ data: Buffer.alloc(0), bytes: 0 }))).sqlstate).toBe('23514');
  });

  it('o mesmo conteúdo é uma linha só (sha256 único)', async () => {
    const data = Buffer.from('mesmo conteudo');
    await insert({ data });
    expect((await dbError(insert({ data }))).sqlstate).toBe('23505');
  });

  it('o evento do anexo está no catálogo do Ledger', async () => {
    const { rows } = await api().query(
      `SELECT added_in FROM event_types WHERE type = 'owner.attachment.received'`,
    );
    expect(rows).toEqual([{ added_in: '0046' }]);
  });
});

describe('a reversão da migração', () => {
  it('recusa quando já há anexo guardado: nada se apaga', () => {
    const down = readFileSync(
      join(import.meta.dirname, '..', 'migrations', '0046_owner_attachments.down.sql'),
      'utf8',
    );
    expect(down).toContain('OWNER_ATTACHMENTS_NOT_EMPTY');
    expect(down.indexOf('RAISE EXCEPTION')).toBeLessThan(down.indexOf('DROP TABLE'));
  });
});
