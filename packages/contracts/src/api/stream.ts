/**
 * Formato do SSE `GET /api/stream` (IMPLEMENTATION.md §11.3). Cada mensagem tem `id: <seq>`, `event: <tipo>` e
 * `data: <StreamEvent em JSON>`. O Jarvis NÃO guarda estado vindo daqui: cada evento só invalida consultas.
 */
import { z } from 'zod';
import { EventTypeSchema } from '../events/catalog';
import { Actor, IsoDateTime, Uuid } from '../primitives';

export const StreamEvent = z.strictObject({
  seq: z.number().int().positive(),
  id: Uuid,
  type: EventTypeSchema,
  ts: IsoDateTime,
  subject: z.strictObject({ type: z.string(), id: z.string() }),
  actor: Actor,
  correlationId: Uuid,
  /** Payload do Ledger, ou `{ truncated: true }` se passar do teto de tamanho do quadro. */
  payload: z.record(z.string(), z.unknown()),
});
export type StreamEvent = z.infer<typeof StreamEvent>;

/**
 * Evento de controle enviado quando a lacuna é maior do que o servidor reenvia (500 eventos): o cliente invalida
 * TODAS as consultas e segue do `seq` indicado.
 */
export const RESYNC_EVENT = 'resync';
export const StreamResync = z.strictObject({ seq: z.number().int().nonnegative() });
export type StreamResync = z.infer<typeof StreamResync>;

/** Quantos eventos o servidor reenvia numa reconexão (§11.3). */
export const STREAM_REPLAY_LIMIT = 500;
/** Intervalo do comentário de batimento, em ms (§11.3). */
export const STREAM_HEARTBEAT_MS = 15_000;
