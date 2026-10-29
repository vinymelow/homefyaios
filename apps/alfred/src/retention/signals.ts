/**
 * Grava um sinal da loja (M12; ADR-055 §6; T-1211): emite `store.signal.received` e insere a linha em `store_signals` (só-acréscimo), na mesma
 * transação de quem chama (o webhook da Shopify, ou a fonte FALSA do Klaviyo/helpdesk). Sem PII crua (INV-004): `subjectRef` é opaco e o payload é
 * mínimo. Devolve o id do sinal (ou o existente, se a chave de idempotência repetiu).
 */
import { uuidv7 } from '@homefy/core';
import type { StoreSignalKind, StoreSignalSource } from '@homefy/contracts/store-signals';
import type { Queryable } from '@homefy/db';
import { emit } from '../ledger/emit';

export interface RecordSignalInput {
  kind: StoreSignalKind;
  source: StoreSignalSource;
  subjectRef: string;
  payload: Record<string, unknown>;
  /** Repetir a mesma chave não gera segundo sinal (o webhook da Shopify reenvia). */
  idempotencyKey?: string | null;
  correlationId?: string;
}

export async function recordStoreSignal(
  tx: Queryable,
  input: RecordSignalInput,
): Promise<{ signalId: string; inserted: boolean }> {
  const signalId = uuidv7();
  const event = await emit(tx, {
    type: 'store.signal.received',
    subject: { type: 'store_signal', id: signalId },
    actor: input.source === 'shopify' ? 'shopify' : 'system',
    payload: {
      signalId,
      kind: input.kind,
      source: input.source,
      subjectRef: input.subjectRef.slice(0, 200),
    },
    ...(input.correlationId ? { correlationId: input.correlationId } : {}),
    ...(input.idempotencyKey ? { idempotencyKey: input.idempotencyKey } : {}),
  });
  if (!event.inserted) {
    // A entrega repetida: o sinal já existe (pelo mesmo seq do evento). Não insere outro.
    const { rows } = await tx.query<{ id: string }>(
      `SELECT id::text FROM store_signals WHERE event_seq = $1`,
      [event.seq],
    );
    return { signalId: rows[0]?.id ?? signalId, inserted: false };
  }
  await tx.query(
    `INSERT INTO store_signals (id, kind, source, subject_ref, payload, event_seq)
     VALUES ($1, $2, $3, $4, $5::jsonb, $6)`,
    [
      signalId,
      input.kind,
      input.source,
      input.subjectRef.slice(0, 200),
      JSON.stringify(input.payload),
      event.seq,
    ],
  );
  return { signalId, inserted: true };
}
