/**
 * Injeção de eventos pela rota de teste da Alfred (INV-017). Vai DIRETO à Alfred (como um produtor de verdade, ex.: o
 * receptor de webhooks), não pelo Jarvis: assim funciona mesmo com o caminho Jarvis → Alfred cortado. A sessão é a do
 * navegador (a rota exige sessão e CSRF como qualquer outra).
 */
import { randomUUID } from 'node:crypto';
import { EVENT_EXAMPLES } from '@homefy/contracts/event-examples';
import { uuidv7 } from '@homefy/core';
import type { BrowserContext } from '@playwright/test';
import { withAdminDb } from './db';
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
      payload: EVENT_EXAMPLES['shopify.order.paid'],
    }),
  });
  if (response.status !== 201) {
    throw new Error(`a injeção do evento falhou: ${response.status} ${await response.text()}`);
  }
  return ((await response.json()) as { seq: number }).seq;
}

/**
 * Um `shopify.order.paid` gravado direto no Ledger (como um receptor de webhooks faria), sem passar pela API. Serve
 * para o intervalo em que a API está fora do ar: o evento existe no Ledger e tem de chegar ao Jarvis quando ela voltar.
 */
export function injectOrderPaidViaLedger(n: number): Promise<number> {
  return withAdminDb(async (db) => {
    const { rows } = await db.query<{ seq: string }>(
      `SELECT out_seq::text AS seq
         FROM append_event($1::uuid, 'shopify.order.paid', 'order', $2, 'shopify', $3::uuid, NULL, NULL, $4::jsonb)`,
      [uuidv7(), `o-e2e-${n}`, uuidv7(), JSON.stringify(EVENT_EXAMPLES['shopify.order.paid'])],
    );
    return Number(rows[0]?.seq);
  });
}
