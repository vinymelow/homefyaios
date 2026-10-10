/** Envelope do Ledger (IMPLEMENTATION.md §6.2). `payload` é validado pelo schema específico do tipo. */
import { z } from 'zod';
import { Actor, IsoDateTime, Uuid } from '../primitives';
import { EVENTS, EventTypeSchema, SubjectType, type EventType } from './catalog';

export const EventEnvelope = z.strictObject({
  id: Uuid,
  /** Posição global no Ledger (preenchida pelo banco). `number` porque JSON não carrega `bigint` (ADR-030). */
  seq: z.number().int().positive().optional(),
  ts: IsoDateTime,
  type: EventTypeSchema,
  schemaVersion: z.number().int().min(1),
  subject: z.strictObject({ type: SubjectType, id: z.string().min(1) }),
  actor: Actor,
  correlationId: Uuid,
  causationId: Uuid.nullable(),
  idempotencyKey: z.string().max(200).nullable(),
  payload: z.unknown(),
});
export type EventEnvelope = z.infer<typeof EventEnvelope>;

/** Envelope + payload, os dois validados: a única forma aceita de ler um evento vindo de fora. */
export function parseEnvelope(input: unknown): EventEnvelope {
  const envelope = EventEnvelope.parse(input);
  const def = EVENTS[envelope.type as EventType];
  if (!def.subjects.includes(envelope.subject.type)) {
    throw new z.ZodError([
      {
        code: 'custom',
        path: ['subject', 'type'],
        message: `${envelope.type} não aceita assunto "${envelope.subject.type}" (aceita: ${def.subjects.join(', ')})`,
        input: envelope.subject.type,
      },
    ]);
  }
  def.payload.parse(envelope.payload);
  return envelope;
}
