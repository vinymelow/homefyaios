/**
 * Injeção de eventos pela rota de teste da Alfred (INV-017). Vai DIRETO à Alfred (como um produtor de verdade, ex.: o
 * receptor de webhooks), não pelo Jarvis: assim funciona mesmo com o caminho Jarvis → Alfred cortado. A sessão é a do
 * navegador (a rota exige sessão e CSRF como qualquer outra).
 */
import { randomUUID } from 'node:crypto';
import { EVENTS } from '@homefy/contracts';
import type { BrowserContext } from '@playwright/test';
import { ALFRED_URL, JARVIS_ORIGIN } from './env';

/** Um `shopify.order.paid` do catálogo de eventos; devolve o `seq` gravado no Ledger. */
export async function injectOrderPaid(context: BrowserContext, n: number): Promise<number> {
  const session = (await context.cookies()).find((c) => c.name === 'hfy_session');
  if (!session) throw new Error('não há sessão aberta no navegador para injetar o evento');
  const response = await fetch(`${ALFRED_URL}/api/test/events`, {
    method: 'POST',
    headers: {
      'content-type': 'application/json',
      cookie: `hfy_session=${session.value}`,
      origin: JARVIS_ORIGIN,
      'x-jarvis': '1',
      'idempotency-key': randomUUID(),
    },
    body: JSON.stringify({
      type: 'shopify.order.paid',
      subject: { type: 'order', id: `o-e2e-${n}` },
      actor: 'shopify',
      payload: EVENTS['shopify.order.paid'].example,
    }),
  });
  if (response.status !== 201) {
    throw new Error(`a injeção do evento falhou: ${response.status} ${await response.text()}`);
  }
  return ((await response.json()) as { seq: number }).seq;
}
