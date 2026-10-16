/**
 * O que o banco impõe para os canais com o dono (M4; ADR-039, ADR-040; migração 0013):
 *   INV-021  cada papel enxerga e escreve só o que lhe cabe (a conversa do dono não vai ao scheduler nem aos agentes);
 *   INV-025  só a API cria e trata a entrada, só o executor (X3) anda com o envio; o conteúdo nunca muda; a mensagem de quem não é
 *            o dono não guarda o corpo; o mesmo id de mensagem e a mesma chave de envio nunca viram duas linhas;
 *   INV-026  o token de voz só existe como HMAC; a chamada encerrada não muda; a confirmação só vale ouvida, no prazo, uma vez.
 */
import { uuidv7 } from '@homefy/core';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { createTestDatabase, type TestDatabase } from '../src/testing/harness';
import { addApproval, count, dbError, expectDenied, seedProposal } from './helpers';

let db: TestDatabase;
beforeAll(async () => {
  db = await createTestDatabase();
});
afterAll(async () => {
  await db.close();
});

const api = () => db.pool('api_rw');
const executor = () => db.pool('executor_rw');
const scheduler = () => db.pool('scheduler_rw');
const agents = () => db.pool('agents_rw');

let counter = 0;
const next = (prefix: string): string => `${prefix}-${(counter += 1)}-${uuidv7()}`;

/** Uma entrada que virou comando (`received`). */
async function insertCommand(over: { externalId?: string; quoted?: string } = {}): Promise<string> {
  const id = uuidv7();
  await api().query(
    `INSERT INTO messages (id, channel, direction, kind, status, external_id, quoted_external_id, body, parsed_command)
     VALUES ($1, 'whatsapp', 'in', 'command', 'received', $2, $3, '1 214',
             '{"kind":"decide_card","decision":"approve","code":214}')`,
    [id, over.externalId ?? next('wamid'), over.quoted ?? null],
  );
  return id;
}

async function insertOut(
  kind: 'card' | 'briefing' | 'alert' | 'reply' = 'reply',
  over: { dedupeKey?: string; severity?: 'normal' | 'critical'; approvalId?: string | null } = {},
): Promise<string> {
  const id = uuidv7();
  await api().query(
    `INSERT INTO messages (id, channel, direction, kind, status, severity, body, dedupe_key, approval_id, send_after)
     VALUES ($1, 'whatsapp', 'out', $2, 'queued', $3, 'Aprovado #214', $4, $5, now())`,
    [id, kind, over.severity ?? 'normal', over.dedupeKey ?? next('dk'), over.approvalId ?? null],
  );
  return id;
}

async function openApproval(): Promise<string> {
  const proposalId = await seedProposal(db.admin, { id: uuidv7() });
  await addApproval(db.admin, proposalId, null);
  const { rows } = await db.admin.query<{ id: string }>(
    'SELECT id FROM approvals WHERE proposal_id = $1',
    [proposalId],
  );
  return (rows[0] as { id: string }).id;
}

describe('quem enxerga e quem escreve a conversa (INV-021, INV-025)', () => {
  it('a API cria a entrada e a saída; o executor, o scheduler e os agentes não criam nada', async () => {
    await insertCommand();
    await insertOut('card');
    for (const pool of [executor(), scheduler(), agents()]) {
      await expectDenied(
        pool.query(
          `INSERT INTO messages (id, channel, direction, kind, status, body, dedupe_key)
           VALUES ($1, 'whatsapp', 'out', 'reply', 'queued', 'oi', $2)`,
          [uuidv7(), next('dk')],
        ),
      );
    }
  });

  it('a API e o executor leem a conversa; o scheduler e os agentes não a enxergam', async () => {
    await api().query('SELECT count(*) FROM messages');
    await executor().query('SELECT count(*) FROM messages');
    await expectDenied(scheduler().query('SELECT count(*) FROM messages'));
    await expectDenied(agents().query('SELECT count(*) FROM messages'));
  });

  it('ninguém apaga mensagem (INV-006): nem a API, nem o executor', async () => {
    const id = await insertCommand();
    await expectDenied(api().query('DELETE FROM messages WHERE id = $1', [id]));
    await expectDenied(executor().query('DELETE FROM messages WHERE id = $1', [id]));
  });

  it('o executor só altera o andamento do envio: não o texto, nem o destino, nem o cartão', async () => {
    const id = await insertOut();
    for (const column of ['body', 'kind', 'severity', 'dedupe_key', 'approval_id', 'direction']) {
      await expectDenied(
        executor().query(`UPDATE messages SET ${column} = ${column} WHERE id = $1`, [id]),
      );
    }
  });

  it('a API só altera o tratamento da entrada: não o texto nem o comando interpretado', async () => {
    const id = await insertCommand();
    for (const column of ['body', 'parsed_command', 'external_id', 'sent_at', 'attempts']) {
      await expectDenied(
        api().query(`UPDATE messages SET ${column} = ${column} WHERE id = $1`, [id]),
      );
    }
  });
});

describe('a forma de cada linha (a entrada e a saída não se misturam)', () => {
  const insert = (columns: string, values: string, params: unknown[] = []) =>
    api().query(
      `INSERT INTO messages (id, channel, ${columns}) VALUES ('${uuidv7()}', 'whatsapp', ${values})`,
      params,
    );

  it('mensagem ignorada não guarda o corpo e diz o motivo (INV-004)', async () => {
    await insert(
      'direction, kind, status, external_id, ignored_reason',
      `'in', 'text', 'ignored', '${next('wamid')}', 'not_operator'`,
    );
    const withBody = await dbError(
      insert(
        'direction, kind, status, external_id, ignored_reason, body',
        `'in', 'text', 'ignored', '${next('wamid')}', 'group', 'texto de um estranho'`,
      ),
    );
    expect(withBody.sqlstate).toBe('23514');
    const noReason = await dbError(
      insert('direction, kind, status, external_id', `'in', 'text', 'ignored', '${next('wamid')}'`),
    );
    expect(noReason.sqlstate).toBe('23514');
  });

  it('um comando traz o comando interpretado; um texto, não', async () => {
    const commandWithout = await dbError(
      insert(
        'direction, kind, status, external_id, body',
        `'in', 'command', 'received', '${next('wamid')}', '1'`,
      ),
    );
    expect(commandWithout.sqlstate).toBe('23514');
    const textWith = await dbError(
      insert(
        'direction, kind, status, external_id, body, parsed_command',
        `'in', 'text', 'received', '${next('wamid')}', 'oi', '{"kind":"status"}'`,
      ),
    );
    expect(textWith.sqlstate).toBe('23514');
    await insert(
      'direction, kind, status, external_id, body',
      `'in', 'text', 'received', '${next('wamid')}', 'bom dia'`,
    );
  });

  it('a entrada sempre traz o id da mensagem; a saída sempre traz a chave de envio e um texto de até 4000 caracteres', async () => {
    expect(
      (await dbError(insert('direction, kind, status, body', `'in', 'text', 'received', 'oi'`)))
        .sqlstate,
    ).toBe('23514');
    expect(
      (await dbError(insert('direction, kind, status, body', `'out', 'reply', 'queued', 'oi'`)))
        .sqlstate,
    ).toBe('23514');
    expect(
      (
        await dbError(
          insert(
            'direction, kind, status, body, dedupe_key',
            `'out', 'reply', 'queued', $1, '${next('dk')}'`,
            ['x'.repeat(4001)],
          ),
        )
      ).sqlstate,
    ).toBe('23514');
    await insert(
      'direction, kind, status, body, dedupe_key',
      `'out', 'reply', 'queued', $1, '${next('dk')}'`,
      ['x'.repeat(4000)],
    );
  });

  it('a entrada não leva dados de envio, e a saída não leva comando nem citação', async () => {
    expect(
      (
        await dbError(
          insert(
            'direction, kind, status, external_id, body, dedupe_key',
            `'in', 'text', 'received', '${next('wamid')}', 'oi', '${next('dk')}'`,
          ),
        )
      ).sqlstate,
    ).toBe('23514');
    expect(
      (
        await dbError(
          insert(
            'direction, kind, status, body, dedupe_key, quoted_external_id',
            `'out', 'reply', 'queued', 'oi', '${next('dk')}', 'wamid-x'`,
          ),
        )
      ).sqlstate,
    ).toBe('23514');
  });

  it('só existe o WhatsApp como canal de mensagens', async () => {
    const error = await dbError(
      api().query(
        `INSERT INTO messages (id, channel, direction, kind, status, body, dedupe_key)
         VALUES ($1, 'voice', 'out', 'reply', 'queued', 'oi', $2)`,
        [uuidv7(), next('dk')],
      ),
    );
    expect(error.sqlstate).toBe('23514');
  });

  it('cada linha nasce no estado inicial da sua direção', async () => {
    const outSent = await dbError(
      api().query(
        `INSERT INTO messages (id, channel, direction, kind, status, body, dedupe_key, external_id, sent_at)
         VALUES ($1, 'whatsapp', 'out', 'reply', 'sent', 'oi', $2, 'wamid-forjado', now())`,
        [uuidv7(), next('dk')],
      ),
    );
    expect(outSent.tag).toBe('MESSAGE_BAD_INITIAL_STATUS');
    const inHandled = await dbError(
      api().query(
        `INSERT INTO messages (id, channel, direction, kind, status, external_id, body, parsed_command, handled_at)
         VALUES ($1, 'whatsapp', 'in', 'command', 'handled', $2, '1', '{"kind":"status"}', now())`,
        [uuidv7(), next('wamid')],
      ),
    );
    expect(inHandled.tag).toBe('MESSAGE_BAD_INITIAL_STATUS');
  });
});

describe('idempotência (INV-003, G-77)', () => {
  it('a mesma mensagem de entrada, entregue duas vezes, é uma linha só', async () => {
    const externalId = next('wamid');
    await insertCommand({ externalId });
    const error = await dbError(insertCommand({ externalId }));
    expect(error.sqlstate).toBe('23505');
    expect(await count(db.admin, 'messages', `external_id = '${externalId}'`)).toBe(1);
  });

  it('a mesma chave de envio nunca vira dois envios', async () => {
    const dedupeKey = next('card');
    await insertOut('card', { dedupeKey });
    const error = await dbError(insertOut('card', { dedupeKey }));
    expect(error.sqlstate).toBe('23505');
  });
});

describe('o andamento da entrada: received → handled, só pela API', () => {
  it('a API trata a entrada e registra o que fez; depois ela é final', async () => {
    const id = await insertCommand();
    await api().query(
      `UPDATE messages SET status = 'handled', handled_at = now(), handled_note = 'cartão #214 aprovado' WHERE id = $1`,
      [id],
    );
    const again = await dbError(
      api().query(`UPDATE messages SET status = 'received', handled_at = NULL WHERE id = $1`, [id]),
    );
    expect(again.tag).toBe('MESSAGE_BAD_TRANSITION');
  });

  it('o executor não trata a entrada, mesmo com o privilégio de coluna sobre `status`', async () => {
    const id = await insertCommand();
    const error = await dbError(
      executor().query(`UPDATE messages SET status = 'handled' WHERE id = $1`, [id]),
    );
    expect(error.tag).toBe('MESSAGE_FORBIDDEN_WRITER');
  });

  it('tratar a entrada exige o instante (a forma da linha)', async () => {
    const id = await insertCommand();
    const error = await dbError(
      api().query(`UPDATE messages SET status = 'handled' WHERE id = $1`, [id]),
    );
    expect(error.sqlstate).toBe('23514');
  });
});

describe('o andamento da saída: queued → sending → sent | failed | queued | skipped, só pelo executor (X3)', () => {
  it('envia: reivindica, grava o id devolvido pela Evolution e o instante, e depois é final', async () => {
    const id = await insertOut('card');
    await executor().query(
      `UPDATE messages SET status = 'sending', attempts = attempts + 1 WHERE id = $1`,
      [id],
    );
    await executor().query(
      `UPDATE messages SET status = 'sent', external_id = $2, sent_at = now() WHERE id = $1`,
      [id, next('wamid-out')],
    );
    const { rows } = await db.admin.query<{ status: string; attempts: number }>(
      'SELECT status, attempts FROM messages WHERE id = $1',
      [id],
    );
    expect(rows[0]).toEqual({ status: 'sent', attempts: 1 });
    const after = await dbError(
      executor().query(`UPDATE messages SET status = 'queued' WHERE id = $1`, [id]),
    );
    expect(after.tag).toBe('MESSAGE_BAD_TRANSITION');
  });

  it('a API não anda com o envio (nem para cancelar)', async () => {
    const id = await insertOut();
    const error = await dbError(
      api().query(`UPDATE messages SET status = 'skipped' WHERE id = $1`, [id]),
    );
    expect(error.tag).toBe('MESSAGE_FORBIDDEN_WRITER');
  });

  it('não pula etapas: queued → sent não existe, e `sent` exige o id e o instante', async () => {
    const id = await insertOut();
    const skip = await dbError(
      executor().query(
        `UPDATE messages SET status = 'sent', external_id = 'x', sent_at = now() WHERE id = $1`,
        [id],
      ),
    );
    expect(skip.tag).toBe('MESSAGE_BAD_TRANSITION');
    await executor().query(`UPDATE messages SET status = 'sending' WHERE id = $1`, [id]);
    const incomplete = await dbError(
      executor().query(`UPDATE messages SET status = 'sent' WHERE id = $1`, [id]),
    );
    expect(incomplete.sqlstate).toBe('23514');
  });

  it('uma tentativa que falhou volta à fila com nova hora, e o contador de tentativas só sobe', async () => {
    const id = await insertOut();
    await executor().query(`UPDATE messages SET status = 'sending', attempts = 1 WHERE id = $1`, [
      id,
    ]);
    await executor().query(
      `UPDATE messages SET status = 'queued', last_error = 'timeout', send_after = now() + interval '30 seconds' WHERE id = $1`,
      [id],
    );
    const down = await dbError(
      executor().query(`UPDATE messages SET attempts = 0 WHERE id = $1`, [id]),
    );
    expect(down.tag).toBe('MESSAGE_ATTEMPTS_DECREASE');
    await executor().query(`UPDATE messages SET status = 'sending', attempts = 2 WHERE id = $1`, [
      id,
    ]);
    await executor().query(
      `UPDATE messages SET status = 'failed', last_error = 'desistiu' WHERE id = $1`,
      [id],
    );
  });

  it('o cartão que deixou de estar aberto não é enviado: skipped, que também é final', async () => {
    const id = await insertOut('card');
    await executor().query(`UPDATE messages SET status = 'sending' WHERE id = $1`, [id]);
    await executor().query(
      `UPDATE messages SET status = 'skipped', last_error = 'cartão já decidido' WHERE id = $1`,
      [id],
    );
    const error = await dbError(
      executor().query(`UPDATE messages SET status = 'sending' WHERE id = $1`, [id]),
    );
    expect(error.tag).toBe('MESSAGE_BAD_TRANSITION');
  });

  it('o id da mensagem na plataforma só é gravado uma vez', async () => {
    const id = await insertOut();
    await executor().query(`UPDATE messages SET status = 'sending' WHERE id = $1`, [id]);
    await executor().query(
      `UPDATE messages SET status = 'sent', external_id = 'wamid-1', sent_at = now() WHERE id = $1`,
      [id],
    );
    const error = await dbError(
      executor().query(`UPDATE messages SET external_id = 'wamid-2' WHERE id = $1`, [id]),
    );
    expect(error.tag).toBe('MESSAGE_IMMUTABLE');
  });

  it('nem o administrador consegue reescrever o texto de uma mensagem (gatilho)', async () => {
    const id = await insertOut();
    const error = await dbError(
      db.admin.query(`UPDATE messages SET body = 'outro' WHERE id = $1`, [id]),
    );
    expect(error.tag).toBe('MESSAGE_IMMUTABLE');
  });

  it('o cartão aponta para a aprovação, e a aprovação tem de existir', async () => {
    const approvalId = await openApproval();
    await insertOut('card', { approvalId });
    const error = await dbError(insertOut('card', { approvalId: uuidv7() }));
    expect(error.sqlstate).toBe('23503');
  });
});

describe('a chamada de voz (INV-026, G-88)', () => {
  async function newCall(
    over: { token?: string; expiresInSeconds?: number } = {},
  ): Promise<string> {
    const id = uuidv7();
    await api().query(
      `INSERT INTO voice_calls (id, external_call_id, token_hash, prompt_hash, mode, expires_at)
       VALUES ($1, $2, $3, 'prompt-hash', 'fake', now() + make_interval(secs => $4))`,
      [id, next('call'), over.token ?? next('hmac'), over.expiresInSeconds ?? 600],
    );
    return id;
  }

  it('só a API cria e encerra chamadas; ninguém mais as enxerga', async () => {
    await newCall();
    for (const pool of [executor(), scheduler(), agents()]) {
      await expectDenied(pool.query('SELECT count(*) FROM voice_calls'));
      await expectDenied(
        pool.query(
          `INSERT INTO voice_calls (id, token_hash, prompt_hash, mode, expires_at) VALUES ($1, 'h', 'p', 'fake', now() + interval '1 minute')`,
          [uuidv7()],
        ),
      );
    }
    await expectDenied(api().query('DELETE FROM voice_calls'));
  });

  it('o token vale uma chamada só: o HMAC é único', async () => {
    const token = next('hmac');
    await newCall({ token });
    expect((await dbError(newCall({ token }))).sqlstate).toBe('23505');
  });

  it('o encerramento é uma atualização só, e a chamada encerrada não muda mais', async () => {
    const id = await newCall();
    await api().query(
      `UPDATE voice_calls SET ended_at = now(), ended_by = 'client', seconds = 184, cost_usd_micros = 153333 WHERE id = $1`,
      [id],
    );
    const again = await dbError(
      api().query(`UPDATE voice_calls SET ended_by = 'expired' WHERE id = $1`, [id]),
    );
    expect(again.tag).toBe('VOICE_CALL_ENDED');
  });

  it('encerrar pela metade (sem duração ou sem custo) é recusado', async () => {
    const id = await newCall();
    const error = await dbError(
      api().query(`UPDATE voice_calls SET ended_at = now(), ended_by = 'client' WHERE id = $1`, [
        id,
      ]),
    );
    expect(error.sqlstate).toBe('23514');
  });

  it('o token, o prompt e o prazo nunca mudam, nem para o administrador', async () => {
    const id = await newCall();
    for (const set of [
      "token_hash = 'outro'",
      "prompt_hash = 'outro'",
      "expires_at = now() + interval '1 day'",
    ]) {
      expect(
        (await dbError(db.admin.query(`UPDATE voice_calls SET ${set} WHERE id = $1`, [id]))).tag,
      ).toBe('VOICE_CALL_IMMUTABLE');
    }
    await expectDenied(
      api().query(`UPDATE voice_calls SET token_hash = 'outro' WHERE id = $1`, [id]),
    );
  });

  it('o prazo precisa ser depois da criação', async () => {
    const error = await dbError(newCall({ expiresInSeconds: -5 }));
    expect(error.sqlstate).toBe('23514');
  });

  it('o custo da chamada entra no cost_ledger pela API, que não o altera nem o apaga (G-87)', async () => {
    const id = uuidv7();
    await api().query(
      `INSERT INTO cost_ledger (id, provider, kind, units, cost_usd_micros, ref_type, ref_id)
       VALUES ($1, 'ultravox', 'voice', 184, 153333, 'voice_call', $2)`,
      [id, uuidv7()],
    );
    await expectDenied(
      api().query(`UPDATE cost_ledger SET cost_usd_micros = 0 WHERE id = $1`, [id]),
    );
    await expectDenied(api().query(`DELETE FROM cost_ledger WHERE id = $1`, [id]));
    // o scheduler não escreve custo (o executor passou a escrever o do vídeo no M5, ADR-041: ver creatives.test.ts)
    await expectDenied(
      scheduler().query(
        `INSERT INTO cost_ledger (id, provider, kind, cost_usd_micros) VALUES ($1, 'x', 'y', 1)`,
        [uuidv7()],
      ),
    );
  });
});

describe('a confirmação do decide por voz (G-86)', () => {
  async function newConfirmation(
    over: { createdAgoSeconds?: number; expiresInSeconds?: number } = {},
  ) {
    const callId = uuidv7();
    await api().query(
      `INSERT INTO voice_calls (id, token_hash, prompt_hash, mode, expires_at) VALUES ($1, $2, 'p', 'fake', now() + interval '10 minutes')`,
      [callId, next('hmac')],
    );
    const id = uuidv7();
    await db.admin.query(
      `INSERT INTO voice_confirmations (id, call_id, short_code, decision, phrase, created_at, expires_at)
       VALUES ($1, $2, 214, 'approve', 'confirmo 214',
               now() - make_interval(secs => $3), now() + make_interval(secs => $4))`,
      [id, callId, over.createdAgoSeconds ?? 0, over.expiresInSeconds ?? 60],
    );
    return id;
  }

  it('só a API a cria; ninguém mais a enxerga', async () => {
    const id = await newConfirmation();
    expect(await count(api(), 'voice_confirmations', `id = '${id}'`)).toBe(1);
    for (const pool of [executor(), scheduler(), agents()]) {
      await expectDenied(pool.query('SELECT count(*) FROM voice_confirmations'));
    }
  });

  it('ser ouvida e ser usada acontecem uma vez cada, nessa ordem', async () => {
    const id = await newConfirmation();
    const early = await dbError(
      api().query(`UPDATE voice_confirmations SET consumed_at = now() WHERE id = $1`, [id]),
    );
    expect(early.sqlstate).toBe('23514'); // não se consome o que não foi ouvido
    await api().query(`UPDATE voice_confirmations SET heard_at = now() WHERE id = $1`, [id]);
    await api().query(`UPDATE voice_confirmations SET consumed_at = now() WHERE id = $1`, [id]);
    expect(
      (
        await dbError(
          api().query(
            `UPDATE voice_confirmations SET consumed_at = now() + interval '1 second' WHERE id = $1`,
            [id],
          ),
        )
      ).tag,
    ).toBe('VOICE_CONFIRMATION_FINAL');
    expect(
      (
        await dbError(
          api().query(
            `UPDATE voice_confirmations SET heard_at = now() + interval '1 second' WHERE id = $1`,
            [id],
          ),
        )
      ).tag,
    ).toBe('VOICE_CONFIRMATION_FINAL');
  });

  it('depois do prazo não se ouve nem se consome', async () => {
    const id = await newConfirmation({ createdAgoSeconds: 120, expiresInSeconds: -60 });
    const heard = await dbError(
      api().query(`UPDATE voice_confirmations SET heard_at = now() WHERE id = $1`, [id]),
    );
    expect(heard.tag).toBe('VOICE_CONFIRMATION_EXPIRED');
  });

  it('a frase, o código e a decisão nunca mudam', async () => {
    const id = await newConfirmation();
    for (const set of ["phrase = 'confirmo 999'", 'short_code = 999', "decision = 'reject'"]) {
      expect(
        (await dbError(db.admin.query(`UPDATE voice_confirmations SET ${set} WHERE id = $1`, [id])))
          .tag,
      ).toBe('VOICE_CONFIRMATION_IMMUTABLE');
    }
  });
});
