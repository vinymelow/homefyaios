/**
 * A caixa de saída (ADR-039 ponto 1; RECONCILIATION G-76, G-77). Tudo o que o Alfred diz ao dono pelo WhatsApp passa por aqui: uma
 * linha `queued` em `messages` e um job em `executor.x3`, na MESMA transação de quem pediu o aviso. Só o `alfred-api` grava (o
 * banco recusa os outros papéis); só o X3, no `alfred-executor`, envia, e SÓ ao `OPERATOR_WHATSAPP`: o destinatário não é uma
 * coluna desta tabela, vem da configuração do processo que envia.
 *
 * A `dedupe_key` é única no banco: a mesma chave nunca vira dois envios, mesmo que o evento que a gerou seja tratado duas vezes.
 * O job é só um empurrão de latência; o X3 também varre o que ficou `queued` sem job (o envio é pelo menos uma vez, um aviso
 * repetido é aceitável e um aviso perdido não).
 */
import { uuidv7 } from '@homefy/core';
import type { PoolClient } from '@homefy/db';
import type { JobQueue } from '../lib/queue';
import { fitMessage } from './format';
import { X3_QUEUE } from './queues';

export interface OwnerMessage {
  /** `card` é o único tipo que gasta a cota diária de cartões (ADR-039 ponto 6). */
  kind: 'card' | 'briefing' | 'alert' | 'reply';
  /** `critical` ignora cota e horário silencioso (G-78). O padrão é `normal`. */
  severity?: 'normal' | 'critical';
  body: string;
  /** Única no banco: a mesma chave nunca vira dois envios (G-77). Ex.: `reply:<id da mensagem>`, `card:<cartão>`. */
  dedupeKey: string;
  /** O cartão a que a mensagem se refere (citá-la responde esse cartão). */
  approvalId?: string | null;
  /** Só sai depois deste instante (o planejador adia o cartão normal para a janela dos cartões). */
  sendAfter?: Date | null;
}

export interface Enqueued {
  id: string;
  /** `false`: a chave já existia, nada novo foi enfileirado. */
  created: boolean;
}

export async function enqueueOwnerMessage(
  tx: PoolClient,
  jobs: JobQueue,
  message: OwnerMessage,
  now: Date = new Date(),
): Promise<Enqueued> {
  const id = uuidv7();
  const inserted = await tx.query(
    `INSERT INTO messages (id, channel, direction, kind, status, severity, body, approval_id, dedupe_key, send_after)
     VALUES ($1, 'whatsapp', 'out', $2, 'queued', $3, $4, $5, $6, $7)
     ON CONFLICT (dedupe_key) WHERE dedupe_key IS NOT NULL DO NOTHING`,
    [
      id,
      message.kind,
      message.severity ?? 'normal',
      fitMessage(message.body),
      message.approvalId ?? null,
      message.dedupeKey,
      message.sendAfter ?? null,
    ],
  );
  if (inserted.rowCount === 0) {
    const existing = await tx.query<{ id: string }>(
      `SELECT id FROM messages WHERE dedupe_key = $1`,
      [message.dedupeKey],
    );
    return { id: (existing.rows[0] as { id: string }).id, created: false };
  }
  const delaySeconds =
    message.sendAfter === null || message.sendAfter === undefined
      ? 0
      : Math.max(0, Math.ceil((message.sendAfter.getTime() - now.getTime()) / 1000));
  await jobs.send(
    X3_QUEUE,
    { messageId: id },
    { tx, singletonKey: id, ...(delaySeconds > 0 ? { startAfterSeconds: delaySeconds } : {}) },
  );
  return { id, created: true };
}
