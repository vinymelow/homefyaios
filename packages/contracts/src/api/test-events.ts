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

/**
 * `POST /api/test/briefing`: monta e enfileira o briefing da manhã ou da noite AGORA, para o teste de ponta a ponta não esperar
 * 08:30 nem 20:00 (G-90). Mesma regra de `/api/test/events`: só existe com ALLOW_TEST_INJECTION=1 (INV-017). Ignora a trava de
 * atraso do briefing (o teste não é uma ocorrência perdida), mas não a de duplicata: o mesmo dia e o mesmo tipo não repetem.
 */
export const TestBriefingRequest = z.strictObject({
  kind: z.enum(['morning', 'evening']),
  /** O dia do relógio do dono (`YYYY-MM-DD`) a que o briefing se refere; padrão: hoje. Dias diferentes dão briefings diferentes. */
  day: z
    .string()
    .regex(/^\d{4}-\d{2}-\d{2}$/)
    .optional(),
});
export type TestBriefingRequest = z.infer<typeof TestBriefingRequest>;

export const TestBriefingResponse = z.strictObject({
  /** `queued`: a mensagem entrou na caixa de saída; `duplicate`: já havia um briefing deste tipo neste dia. */
  outcome: z.enum(['queued', 'duplicate']),
  period: z.string(),
  messageId: z.uuid(),
});
export type TestBriefingResponse = z.infer<typeof TestBriefingResponse>;
