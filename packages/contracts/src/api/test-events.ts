/** Injeção de eventos de teste (`POST /api/test/events`): só existe com ALLOW_TEST_INJECTION=1, jamais em produção (INV-017). */
import { z } from 'zod';
import { EventTypeSchema, SubjectType } from '../events/catalog';
import { Actor } from '../primitives';

export const TestEventRequest = z.strictObject({
  type: EventTypeSchema,
  subject: z.strictObject({ type: SubjectType, id: z.string().min(1).max(200) }),
  actor: Actor,
  payload: z.record(z.string(), z.unknown()),
});
export type TestEventRequest = z.infer<typeof TestEventRequest>;

export const TestEventResponse = z.strictObject({
  id: z.uuid(),
  seq: z.number().int().positive(),
  inserted: z.boolean(),
});
export type TestEventResponse = z.infer<typeof TestEventResponse>;
