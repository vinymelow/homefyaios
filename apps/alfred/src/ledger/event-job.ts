/**
 * O job que o despachante do Ledger enfileira para cada assinante de um evento (`dispatcher.ts`), e a leitura do evento
 * que um worker faz ao recebê-lo. O job leva só ids: o conteúdo vem do Ledger, que é a verdade (INV-009).
 */
import { InvariantError } from '@homefy/core';
import type { Queryable } from '@homefy/db';

export interface EventJob {
  eventId: string;
  seq: number;
  type: string;
  subscriber: string;
}

export interface StoredEvent {
  id: string;
  type: string;
  subject_type: string;
  subject_id: string;
  actor: string;
  payload: unknown;
  correlation_id: string;
}

export async function loadEvent(db: Queryable, id: string): Promise<StoredEvent> {
  const { rows } = await db.query<StoredEvent>(
    `SELECT id, type, subject_type, subject_id, actor, payload, correlation_id FROM events WHERE id = $1`,
    [id],
  );
  const event = rows[0];
  // O despachante só enfileira eventos que existem: se sumiu, algo está muito errado (e o job tenta de novo).
  if (!event) throw new InvariantError(`o evento ${id} do job não existe no Ledger`);
  return event;
}
