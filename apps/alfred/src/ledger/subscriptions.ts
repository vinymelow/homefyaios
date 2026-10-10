/**
 * Quem recebe cada tipo de evento (IMPLEMENTATION.md §6.1, passo 4). O despachante cria um job por assinante.
 * Cada milestone registra os seus consumidores aqui; no M0 não há nenhum, só a infraestrutura.
 */
import { EVENT_TYPES, type EventType } from '@homefy/contracts';

export interface Subscriber {
  /** Nome estável do consumidor: entra na `singletonKey` (`<id do evento>:<nome>`). */
  name: string;
  /** Fila de destino. Criada pelo migrador. */
  queue: string;
}

export type Subscriptions = Readonly<Record<EventType, readonly Subscriber[]>>;

/** Todo tipo do catálogo tem entrada (vazia, se ninguém o consome): nenhum evento fica sem decisão. */
export function makeSubscriptions(
  partial: Partial<Record<EventType, readonly Subscriber[]>> = {},
): Subscriptions {
  return Object.fromEntries(EVENT_TYPES.map((t) => [t, partial[t] ?? []])) as Subscriptions;
}

/** Todas as filas citadas, sem repetição (para o migrador criar e o despachante conferir). */
export function queuesOf(subscriptions: Subscriptions): string[] {
  return [
    ...new Set(Object.values(subscriptions).flatMap((subs) => subs.map((s) => s.queue))),
  ].sort();
}

export const SUBSCRIPTIONS: Subscriptions = makeSubscriptions({});
