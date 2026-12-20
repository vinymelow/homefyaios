/**
 * `POST /webhooks/shopify/:slug` (T-103; IMPLEMENTATION.md §10.2). A única porta pública do Alfred para a Shopify (o
 * Caddy da borda publica só `/webhooks/shopify/*`, `/webhooks/evolution/*`, `/webhooks/meta` e `/voice/tools/*`).
 *
 * O que a rota FAZ, nesta ordem, e o que NUNCA faz:
 *  1. lê o corpo BRUTO (a assinatura é do byte exato; reserializar o JSON a invalidaria);
 *  2. confere `X-Shopify-Hmac-SHA256` com o client secret, em tempo constante. Errada ou ausente: 401, e nada mais acontece;
 *  3. confere a loja (`X-Shopify-Shop-Domain`) e que o tópico do cabeçalho é o do caminho;
 *  4. traduz o corpo em UM evento mínimo (sem dados de cliente) e o grava no Ledger com a chave de idempotência
 *     `shopify:wh:<id da entrega>` (§6.2), junto da linha de `webhook_receipts` (a deduplicação), na mesma transação;
 *  5. responde 200. Não lê a loja, não escreve no espelho, não decide nada: o processamento é do despachante (INV-022).
 * A Shopify reenvia a mesma entrega se não receber 200 a tempo; a chave de idempotência e a PK do recibo tornam isso
 * inofensivo: a entrega repetida responde 200 e não gera segundo evento.
 *
 * Corpo que a Shopify assinou mas que não bate com o contrato esperado NÃO é recusado com erro (a Shopify removeria a
 * assinatura depois de falhas seguidas): é registrado como recebido, vira um aviso de saúde e a reconciliação noturna
 * cobre o que o evento perdido deixou.
 */
import { NotFoundError, UnauthorizedError, ValidationError } from '@homefy/core';
import { withTransaction, type Pool } from '@homefy/db';
import type { FastifyInstance, FastifyRequest } from 'fastify';
import { ZodError } from 'zod';
import {
  mapWebhook,
  verifyWebhookSignature,
  type MappedWebhook,
} from '../../connectors/shopify/webhook';
import { WEBHOOK_TOPICS, type WebhookSlug } from '../../connectors/shopify/version';
import { emitDynamic } from '../../ledger/emit';
import { recordStoreSignal } from '../../retention/signals';
import { limitBy, type RateLimiter } from '../rate-limit';

export interface ShopifyWebhookDeps {
  /** Pool do papel `api_rw`: grava o evento e o recibo. */
  pool: Pool;
  /** O client secret do app: contém segredo, nunca registrar. `null`: ainda não conectado em Conexões (ADR-053): todo webhook é recusado. */
  clientSecret: string | null;
  /** Só webhooks desta loja são aceitos. */
  shopDomain: string;
  /** Teto por IP (a Shopify tem muitos IPs, cada um manda pouco; um IP que inunda é outra coisa). */
  limiter: RateLimiter;
}

const MAX_BODY_BYTES = 1_048_576;
const MAX_ID_LENGTH = 200;

const isSlug = (value: string): value is WebhookSlug => Object.hasOwn(WEBHOOK_TOPICS, value);

const header = (request: FastifyRequest, name: string): string | undefined => {
  const value = request.headers[name];
  return typeof value === 'string' ? value : undefined;
};

export function registerShopifyWebhookRoutes(app: FastifyInstance, deps: ShopifyWebhookDeps): void {
  // Escopo próprio: só aqui o JSON chega como Buffer. O resto da API continua com o parser normal.
  app.register((scope, _options, done) => {
    scope.addContentTypeParser(
      'application/json',
      { parseAs: 'buffer', bodyLimit: MAX_BODY_BYTES },
      (_request, body, parsed) => parsed(null, body),
    );

    scope.post(
      '/webhooks/shopify/:slug',
      { bodyLimit: MAX_BODY_BYTES, onRequest: limitBy(deps.limiter, 'shopify-webhook') },
      async (request, reply) => {
        const { slug } = request.params as { slug: string };
        if (!isSlug(slug))
          throw new NotFoundError('webhook.unknown_topic', 'tópico de webhook desconhecido');

        const raw = request.body as Buffer;
        if (deps.clientSecret === null || deps.clientSecret === '') {
          // Sem o client secret não há como conferir: recusado, sem ler o corpo (ADR-053; INV-011).
          request.log.warn(
            { slug },
            'webhook da Shopify recusado: o client secret não está conectado',
          );
          throw new UnauthorizedError('webhook.not_configured', 'webhook da Shopify não conectado');
        }
        if (
          !verifyWebhookSignature(raw, header(request, 'x-shopify-hmac-sha256'), deps.clientSecret)
        ) {
          // Sem dizer qual parte falhou, e sem registrar o corpo.
          request.log.warn({ slug }, 'webhook da Shopify recusado: assinatura inválida');
          throw new UnauthorizedError('webhook.bad_signature', 'assinatura do webhook inválida');
        }
        if (header(request, 'x-shopify-shop-domain') !== deps.shopDomain) {
          request.log.warn({ slug }, 'webhook da Shopify recusado: loja diferente da configurada');
          throw new UnauthorizedError('webhook.wrong_shop', 'webhook de outra loja');
        }
        const topic = header(request, 'x-shopify-topic');
        if (topic !== WEBHOOK_TOPICS[slug].header) {
          throw new ValidationError(
            'webhook.topic_mismatch',
            'o tópico do cabeçalho não é o do caminho',
          );
        }
        const webhookId = header(request, 'x-shopify-webhook-id');
        if (!webhookId || webhookId.length > MAX_ID_LENGTH) {
          throw new ValidationError('webhook.missing_id', 'falta o identificador da entrega');
        }

        // Daqui em diante é a Shopify de verdade falando, e o formato é problema nosso, não dela.
        let mapped: MappedWebhook;
        let drift: string | null = null;
        try {
          mapped = mapWebhook(slug, JSON.parse(raw.toString('utf8')) as unknown, webhookId);
        } catch (error) {
          drift =
            error instanceof SyntaxError
              ? 'corpo que não é JSON'
              : error instanceof ZodError
                ? `campos fora do contrato: ${error.issues
                    .slice(0, 3)
                    .map((i) => i.path.join('.') || '(raiz)')
                    .join(', ')}`
                : 'valor monetário fora do formato';
          mapped = { kind: 'ignored', reason: drift };
        }

        const stored = await withTransaction(deps.pool, async (tx) => {
          let eventSeq: number | null = null;
          if (mapped.kind === 'event') {
            const event = await emitDynamic(tx, {
              type: mapped.type,
              subject: mapped.subject,
              actor: 'shopify',
              payload: mapped.payload,
              idempotencyKey: `shopify:wh:${webhookId}`,
            });
            eventSeq = event.seq;
          } else if (mapped.kind === 'signal') {
            // Um sinal da loja (M12; ADR-055 §6): o evento + a linha em `store_signals`, na mesma transação. Reembolso e cancelamento nunca viram ação.
            await recordStoreSignal(tx, {
              kind: mapped.signalKind,
              source: 'shopify',
              subjectRef: mapped.subjectRef,
              payload: mapped.payload,
              idempotencyKey: `shopify:wh:${webhookId}`,
            });
          } else if (drift !== null) {
            await emitDynamic(tx, {
              type: 'health.degraded',
              subject: { type: 'component', id: 'shopify-webhooks' },
              actor: 'system',
              payload: {
                component: 'shopify-webhooks',
                detail: `${topic}: ${drift}`.slice(0, 500),
              },
              // No máximo um aviso por tópico por dia: um contrato quebrado não pode inundar o Ledger.
              idempotencyKey: `health:shopify-webhooks:${slug}:${new Date().toISOString().slice(0, 10)}`,
            });
          }
          const receipt = await tx.query(
            `INSERT INTO webhook_receipts (source, delivery_id, topic, event_seq)
             VALUES ('shopify', $1, $2, $3) ON CONFLICT (source, delivery_id) DO NOTHING`,
            [webhookId, topic, eventSeq],
          );
          return { duplicate: receipt.rowCount === 0, eventSeq };
        });

        request.log.info(
          {
            slug,
            webhookId,
            outcome: stored.duplicate
              ? 'repetida'
              : mapped.kind === 'event'
                ? 'evento gravado'
                : mapped.kind === 'signal'
                  ? `sinal (${mapped.signalKind})`
                  : `ignorada (${mapped.reason})`,
          },
          'webhook da Shopify recebido',
        );
        return reply.code(200).send({});
      },
    );
    done();
  });
}
