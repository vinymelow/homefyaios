/**
 * O webhook da Evolution sem terminal (M11; ADR-053 ponto 5). Quando o WhatsApp está conectado em Conexões, o executor (o único com a chave da
 * instância, INV-001) confere o webhook da instância e o registra apontando para a Alfred, com o segredo do cabeçalho `X-Evolution-Secret` que o
 * instalador gerou. Só registra quando a instância NÃO tem webhook ligado ou já aponta para nós: um webhook para outro endereço é do dono e não é
 * trocado (INV-006: nunca desfazer automaticamente); a tela diz o que fazer. O registro vai ao Ledger, sem o segredo (INV-008, INV-009).
 */
import type { Pool } from '@homefy/db';
import type { EvolutionWriter } from '../connectors/evolution/writer';
import { emit } from '../ledger/emit';
import type { Logger } from '../lib/logger';

export type WebhookOutcome =
  { kind: 'registered' } | { kind: 'already' } | { kind: 'other_destination' } | { kind: 'failed' };

const same = (a: string | null, b: string): boolean =>
  a !== null && a.replace(/\/+$/, '') === b.replace(/\/+$/, '');

export async function ensureEvolutionWebhook(options: {
  pool: Pool;
  writer: EvolutionWriter;
  instance: string;
  registration: { url: string; secret: string };
  logger: Logger;
}): Promise<WebhookOutcome> {
  const { writer, registration, logger } = options;
  try {
    const current = await writer.findWebhook();
    if (
      current !== null &&
      current.enabled &&
      current.url !== null &&
      !same(current.url, registration.url)
    ) {
      logger.warn({}, 'o webhook da instância aponta para outro endereço: não troco (é do dono)');
      return { kind: 'other_destination' };
    }
    if (
      current !== null &&
      current.enabled &&
      same(current.url, registration.url) &&
      current.byEvents &&
      current.events.includes('MESSAGES_UPSERT')
    ) {
      return { kind: 'already' };
    }
    await writer.setWebhook(registration);
    await emit(options.pool, {
      type: 'channel.webhook_registered',
      subject: { type: 'component', id: 'evolution-webhook' },
      actor: 'executor:X3',
      payload: { instance: options.instance, url: registration.url },
    });
    logger.info({ instancia: options.instance }, 'webhook da Evolution registrado na instância');
    return { kind: 'registered' };
  } catch (error) {
    // Só o tipo: a mensagem pode ter vindo da plataforma (INV-004).
    logger.warn(
      { errorType: error instanceof Error ? error.name : typeof error },
      'não consegui conferir ou registrar o webhook da Evolution',
    );
    return { kind: 'failed' };
  }
}
