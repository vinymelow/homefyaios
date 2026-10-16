/**
 * A conversa com o Alfred no WhatsApp (`GET /api/messages`, a gaveta de comunicação do Jarvis; IMPLEMENTATION.md §11.2 e §12.4;
 * RECONCILIATION G-90). Só leitura: o Jarvis mostra o que entrou e o que saiu, com o estado de cada envio, e nunca manda mensagem.
 *
 * A mensagem de quem não é o dono (ignorada) vem SEM corpo: o texto dela nem foi guardado (INV-004, INV-025). O corpo que aparece
 * aqui é o que o próprio dono escreveu ou o que o Alfred mandou a ele.
 */
import { z } from 'zod';
import { IsoDateTime, Uuid } from '../primitives';

export const MESSAGE_KINDS = ['command', 'text', 'card', 'briefing', 'alert', 'reply'] as const;
export const MESSAGE_STATUSES = [
  'received',
  'handled',
  'ignored',
  'queued',
  'sending',
  'sent',
  'failed',
  'skipped',
] as const;
export const MESSAGE_IGNORED_REASONS = [
  'not_operator',
  'group',
  'from_me',
  'not_text',
  'forwarded',
  'too_old',
  'unverified_sender',
] as const;

export const MessageView = z.strictObject({
  id: Uuid,
  /** `in`: o dono escreveu; `out`: o Alfred mandou. */
  direction: z.enum(['in', 'out']),
  kind: z.enum(MESSAGE_KINDS),
  status: z.enum(MESSAGE_STATUSES),
  severity: z.enum(['normal', 'critical']),
  /** O texto. `null` na entrada ignorada: o corpo de quem não é o dono nunca é guardado. */
  body: z.string().nullable(),
  /** O cartão a que a mensagem se refere (o "#214"); citá-la responde esse cartão. */
  approvalCode: z.number().int().positive().nullable(),
  /** Entrada: o que o analisador entendeu (`decide_card`, `status`...); `null` se foi texto livre. */
  command: z.string().nullable(),
  createdAt: IsoDateTime,
  /** Saída na fila: quando está programada para sair (a janela do briefing); `null` se sai agora ou já saiu. */
  scheduledFor: IsoDateTime.nullable(),
  sentAt: IsoDateTime.nullable(),
  handledAt: IsoDateTime.nullable(),
  /** Saída: quantas vezes o envio já foi tentado. */
  attempts: z.number().int().min(0),
  /** Entrada ignorada: por que (o código, não o texto). */
  ignoredReason: z.enum(MESSAGE_IGNORED_REASONS).nullable(),
});
export type MessageView = z.infer<typeof MessageView>;

export const MESSAGES_DEFAULT_LIMIT = 30;
export const MESSAGES_MAX_LIMIT = 100;

/** Paginação por cursor, nunca por número de página (§11.1). Da mais nova para a mais antiga. */
export const MessagesPage = z.strictObject({
  items: z.array(MessageView),
  /** Passe em `?cursor=` para a página seguinte; `null` quando acabou. */
  nextCursor: z.string().nullable(),
});
export type MessagesPage = z.infer<typeof MessagesPage>;
