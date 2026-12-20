/**
 * `POST /webhooks/evolution/:slug` (T-403; ADR-039 ponto 2; RECONCILIATION G-81; INV-004, INV-025). A porta pública do Alfred para
 * o WhatsApp: o Caddy da borda publica só `/webhooks/shopify/*`, `/webhooks/evolution/*`, `/webhooks/meta` e `/voice/tools/*`.
 *
 * O que a rota FAZ, nesta ordem, e o que NUNCA faz:
 *  1. confere `X-Evolution-Secret` em tempo constante ANTES de ler o corpo. Errado ou ausente: 401, e nada mais acontece (nada é
 *     gravado, nem o corpo nem o remetente);
 *  2. só o evento `messages-upsert` é tratado; outro responde 200 e é ignorado (a Evolution não deve reentregar);
 *  3. `parseEvolutionWebhook` decide, mensagem a mensagem, se vale como mensagem do dono (texto, recente, não encaminhada, do
 *     `OPERATOR_WHATSAPP`) ou é ignorada, e por quê. A mensagem ignorada vira uma linha `ignored` SEM o corpo;
 *  4. a que vale vira uma linha `received` e um `message.received` no Ledger, na MESMA transação, com o comando já interpretado
 *     pelo analisador puro (`parseOwnerCommand`: código determinístico, nunca um modelo). A mesma mensagem entregue duas vezes é
 *     uma linha só e um evento só (o id da mensagem na Evolution é único);
 *  5. responde 200. Não cumpre comando nenhum: isso é do `channels.inbound`, que o despachante aciona pelo evento (INV-022).
 *
 * O corpo bruto da Evolution traz a `apikey` da instância e o texto de quem escreveu: nunca vai ao Ledger nem ao log. Corpo que
 * não bate com o contrato NÃO é recusado com erro (a Evolution passaria a tratar o webhook como quebrado): vira um aviso de saúde.
 */
import { parseOwnerCommand, toEventCommand } from '@homefy/contracts';
import { NotFoundError, UnauthorizedError, uuidv7 } from '@homefy/core';
import { withTransaction, type Pool, type PoolClient } from '@homefy/db';
import type { FastifyInstance, FastifyRequest } from 'fastify';
import type { WhatsappInboundConfig } from '../../config';
import {
  EVOLUTION_SECRET_HEADER,
  parseEvolutionWebhook,
  secretMatches,
  type InboundDecision,
} from '../../connectors/evolution/webhook';
import { emit } from '../../ledger/emit';
import { limitBy, type RateLimiter } from '../rate-limit';

export interface EvolutionWebhookDeps {
  /** Pool do papel `api_rw`: grava a mensagem e o evento. */
  pool: Pool;
  /** Contém o segredo do webhook: nunca registrar. */
  whatsapp: Pick<
    WhatsappInboundConfig,
    'operatorDigits' | 'webhookSecret' | 'maxCommandAgeSeconds'
  >;
  /** Teto por IP: a Evolution é um IP só; quem inunda (com o segredo) é outra coisa. */
  limiter: RateLimiter;
  /** O "agora" da conferência de idade da mensagem. Os testes o fixam. */
  clock?: () => Date;
}

/** Uma entrega com várias mensagens cabe folgada; texto de WhatsApp tem 8 KB no máximo (o resto é o envelope). */
const MAX_BODY_BYTES = 65_536;
/** O único evento que a Evolution entrega aqui (`byEvents`: o nome do evento vai no fim do caminho). */
const HANDLED_SLUG = 'messages-upsert';
const SLUG_FORMAT = /^[a-z][a-z0-9-]{0,39}$/;

export interface EvolutionWebhookResult {
  accepted: number;
  ignored: number;
  duplicates: number;
  /** Por que nada foi tratado (evento que não é `messages-upsert`, corpo fora do contrato, ou o número do dono ainda não conectado). */
  skipped?: 'event' | 'malformed' | 'not_connected';
}

const header = (request: FastifyRequest, name: string): string | undefined => {
  const value = request.headers[name];
  return typeof value === 'string' ? value : undefined;
};

/** Grava as decisões numa transação só. Devolve quantas viraram mensagem do dono, quantas foram ignoradas e quantas já existiam. */
async function store(tx: PoolClient, decisions: readonly InboundDecision[]) {
  const counts = { accepted: 0, ignored: 0, duplicates: 0 };
  for (const decision of decisions) {
    const id = uuidv7();
    if (!decision.accepted) {
      // Quem não é o dono: só o id e o motivo. O corpo nunca chegou até aqui (INV-004, INV-025).
      const { rowCount } = await tx.query(
        `INSERT INTO messages (id, channel, direction, kind, status, external_id, ignored_reason)
         VALUES ($1, 'whatsapp', 'in', 'text', 'ignored', $2, $3)
         ON CONFLICT (channel, external_id) WHERE direction = 'in' DO NOTHING`,
        [id, decision.externalId, decision.reason],
      );
      if (rowCount === 1) counts.ignored += 1;
      else counts.duplicates += 1;
      continue;
    }

    const command = parseOwnerCommand(decision.text);
    const parsed = command === null ? null : toEventCommand(command);
    const { rowCount } = await tx.query(
      `INSERT INTO messages
         (id, channel, direction, kind, status, external_id, quoted_external_id, body, parsed_command)
       VALUES ($1, 'whatsapp', 'in', $2, 'received', $3, $4, $5, $6::jsonb)
       ON CONFLICT (channel, external_id) WHERE direction = 'in' DO NOTHING`,
      [
        id,
        command === null ? 'text' : 'command',
        decision.externalId,
        decision.quotedExternalId,
        decision.text,
        parsed === null ? null : JSON.stringify(parsed),
      ],
    );
    if (rowCount !== 1) {
      counts.duplicates += 1; // a Evolution reentregou: a primeira linha e o primeiro evento valem
      continue;
    }
    await emit(tx, {
      type: 'message.received',
      subject: { type: 'message', id },
      actor: 'system',
      payload: { channel: 'whatsapp', externalId: decision.externalId, parsedCommand: parsed },
      idempotencyKey: `whatsapp:in:${decision.externalId}`,
    });
    counts.accepted += 1;
  }
  return counts;
}

export function registerEvolutionWebhookRoutes(
  app: FastifyInstance,
  deps: EvolutionWebhookDeps,
): void {
  const clock = deps.clock ?? (() => new Date());

  app.post(
    '/webhooks/evolution/:slug',
    {
      bodyLimit: MAX_BODY_BYTES,
      onRequest: [
        limitBy(deps.limiter, 'evolution-webhook'),
        // Antes do corpo: quem não tem o segredo não faz o servidor nem ler o que mandou.
        async (request) => {
          if (
            !secretMatches(
              header(request, EVOLUTION_SECRET_HEADER.toLowerCase()),
              deps.whatsapp.webhookSecret,
            )
          ) {
            // Sem dizer o que falhou, e sem registrar o corpo nem o cabeçalho.
            request.log.warn('webhook da Evolution recusado: segredo inválido');
            throw new UnauthorizedError('webhook.bad_secret', 'segredo do webhook inválido');
          }
        },
      ],
    },
    async (request): Promise<EvolutionWebhookResult> => {
      const { slug } = request.params as { slug: string };
      if (!SLUG_FORMAT.test(slug)) {
        throw new NotFoundError('webhook.unknown_event', 'evento de webhook desconhecido');
      }
      if (slug !== HANDLED_SLUG)
        return { accepted: 0, ignored: 0, duplicates: 0, skipped: 'event' };
      // Sem o número do dono em Conexões ninguém dá ordens (ADR-053; INV-011, INV-025): nada é lido nem gravado.
      const operatorDigits = deps.whatsapp.operatorDigits;
      if (operatorDigits === null) {
        request.log.warn('webhook da Evolution sem o número do dono conectado: nada tratado');
        return { accepted: 0, ignored: 0, duplicates: 0, skipped: 'not_connected' };
      }

      const outcome = parseEvolutionWebhook(request.body, {
        operatorDigits,
        now: clock(),
        maxAgeSeconds: deps.whatsapp.maxCommandAgeSeconds,
      });

      if (outcome.kind === 'wrong_event') {
        return { accepted: 0, ignored: 0, duplicates: 0, skipped: 'event' };
      }
      if (outcome.kind === 'malformed') {
        // O segredo conferiu, então é a Evolution de verdade falando e o formato é problema nosso (a versão mudou?).
        await withTransaction(deps.pool, (tx) =>
          emit(tx, {
            type: 'health.degraded',
            subject: { type: 'component', id: 'evolution-webhook' },
            actor: 'system',
            payload: {
              component: 'evolution-webhook',
              detail: 'o corpo do webhook não bate com o contrato da Evolution v2.3',
            },
            // No máximo um aviso por dia: um contrato quebrado não pode inundar o Ledger.
            idempotencyKey: `health:evolution-webhook:${clock().toISOString().slice(0, 10)}`,
          }),
        );
        request.log.warn('webhook da Evolution fora do contrato: aviso de saúde registrado');
        return { accepted: 0, ignored: 0, duplicates: 0, skipped: 'malformed' };
      }

      const counts = await withTransaction(deps.pool, (tx) => store(tx, outcome.decisions));
      // Nunca o texto, o número nem o id da mensagem: só as contagens.
      request.log.info(counts, 'webhook da Evolution tratado');
      return counts;
    },
  );
}
