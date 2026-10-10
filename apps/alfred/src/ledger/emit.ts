/**
 * Emissão tipada de eventos: valida o assunto, o emissor e o payload contra o catálogo (@homefy/contracts)
 * ANTES de falar com o banco, e só então chama `append_event`. O banco repete a validação do tipo e da identidade
 * do emissor (defesa em profundidade), mas o erro útil sai daqui, com a causa.
 */
import {
  Actor,
  EVENTS,
  parsePayload,
  type EventPayload,
  type EventType,
  type SubjectType,
} from '@homefy/contracts';
import { InvariantError, uuidv7, ValidationError } from '@homefy/core';
import { appendEvent, type Queryable } from '@homefy/db';

export interface EmitInput<T extends EventType> {
  type: T;
  subject: { type: SubjectType; id: string };
  actor: string;
  payload: EventPayload<T>;
  /** O fluxo inteiro (uma execução de playbook). Se omitido, o evento abre um fluxo novo. */
  correlationId?: string;
  /** O evento que causou este. */
  causationId?: string | null;
  /** Repetir a mesma chave devolve o evento original (`inserted: false`). */
  idempotencyKey?: string | null;
}

export interface EmitResult {
  /** Id do evento GRAVADO: o original, quando a chave de idempotência já existia. */
  id: string;
  seq: number;
  inserted: boolean;
}

export async function emit<T extends EventType>(
  db: Queryable,
  input: EmitInput<T>,
): Promise<EmitResult> {
  const def = EVENTS[input.type];
  if (!def.subjects.includes(input.subject.type)) {
    throw new ValidationError(
      'event.bad_subject',
      `${input.type} não aceita assunto "${input.subject.type}" (aceita: ${def.subjects.join(', ')})`,
    );
  }
  const actor = Actor.safeParse(input.actor);
  if (!actor.success)
    throw new ValidationError('event.bad_actor', `ator inválido: "${input.actor}"`);
  if (!def.actors.includes(actor.data)) {
    throw new ValidationError(
      'event.bad_actor',
      `${input.type} não pode ser emitido por "${actor.data}" (emissores: ${def.actors.join(', ')})`,
    );
  }
  const payload = parsePayload(input.type, input.payload); // ZodError se não bater com o schema do tipo

  const candidateId = uuidv7();
  const { seq, inserted } = await appendEvent(db, {
    id: candidateId,
    type: input.type,
    subjectType: input.subject.type,
    subjectId: input.subject.id,
    actor: actor.data,
    correlationId: input.correlationId ?? uuidv7(),
    causationId: input.causationId ?? null,
    idempotencyKey: input.idempotencyKey ?? null,
    payload,
  });
  if (inserted) return { id: candidateId, seq, inserted };

  // Chave repetida: o `candidateId` nunca foi gravado. Devolve o id do evento que já existia.
  const { rows } = await db.query<{ id: string }>('SELECT id FROM events WHERE seq = $1', [seq]);
  const stored = rows[0];
  if (!stored) throw new InvariantError(`evento ${seq} some do Ledger logo após a idempotência`);
  return { id: stored.id, seq, inserted };
}
