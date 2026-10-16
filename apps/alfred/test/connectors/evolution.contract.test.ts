/**
 * Contrato do cliente da Evolution API v2.3 (INV-007, T-402): o MESMO cliente que roda em produção, lendo as respostas gravadas em
 * `test/fixtures/evolution`. Se o formato real divergir quando o dono entregar a instância, é aqui que o teste diz onde.
 * (As fixtures da ENTRADA — `MESSAGES_UPSERT` — são lidas por `evolution-webhook.contract.test.ts`.)
 */
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import { EVOLUTION_API_VERSION } from '../../src/connectors/evolution/version';
import { createEvolutionWriter, type EvolutionWriter } from '../../src/connectors/evolution/writer';

const fixture = (name: string): unknown =>
  JSON.parse(readFileSync(join(import.meta.dirname, '../fixtures/evolution', name), 'utf8'));

const respond =
  (name: string, status = 200) =>
  async () =>
    new Response(JSON.stringify(fixture(name)), {
      status,
      headers: { 'content-type': 'application/json' },
    });

function writerAnswering(name: string, status = 200): EvolutionWriter {
  return createEvolutionWriter({
    baseUrl: 'https://evolution.exemplo.com',
    instance: 'homefy',
    apiKey: 'example-write-key-not-real-fixture',
    fetch: respond(name, status),
  });
}

describe('a Evolution API v2.3', () => {
  it('a versão fixada é a 2.3 (mudar exige nova ADR e novas fixtures)', () => {
    expect(EVOLUTION_API_VERSION).toBe('2.3');
  });

  it('o envio de texto devolve o id da mensagem que o dono vai citar', async () => {
    const result = await writerAnswering('send-text-response.json', 201).sendText({
      number: '351912345678',
      text: 'Aprovado #214',
    });
    expect(result).toEqual({ externalId: 'BAE5F4CA4B4D3B9B', status: 'PENDING' });
  });

  it('o estado da conexão', async () => {
    expect(await writerAnswering('connection-state.json').connectionState()).toBe('open');
  });

  it('a configuração do webhook que a Evolution devolve', async () => {
    expect(await writerAnswering('webhook-find.json').findWebhook()).toEqual({
      enabled: true,
      url: 'https://alfred.exemplo.com/webhooks/evolution',
      byEvents: true,
      events: ['MESSAGES_UPSERT'],
    });
  });

  it('as fixtures não carregam dado pessoal nem chave de verdade', () => {
    for (const name of [
      'send-text-response.json',
      'messages-upsert-text.json',
      'webhook-find.json',
    ]) {
      const text = JSON.stringify(fixture(name));
      expect(text).not.toMatch(/sk-|Bearer |[A-Za-z0-9+/]{40,}/);
    }
  });
});
