/**
 * `GET|POST /webhooks/meta` (M15; ADR-073 pontos 1 e 2; IMPLEMENTATION.md §11.2). A porta pública dos comentários do Instagram e do Facebook.
 *
 *  - GET: a verificação do endpoint. A Meta manda `hub.mode=subscribe`, `hub.verify_token` e `hub.challenge`; com o token certo devolvemos o
 *    desafio em texto puro. Sem o token conectado ou com outro token: 403.
 *  - POST: lê o corpo BRUTO, confere `X-Hub-Signature-256` com a chave do app (tempo constante; errada: 401 e nada acontece), lê SÓ os
 *    comentários que casam com as palavras de `social.yaml` e grava cada um em `social_comments` + `social.comment.received`, na mesma
 *    transação, com a chave `meta:comment:<plataforma>:<id>`. A Meta reentrega o que não recebeu 200: a chave torna isso inofensivo.
 *
 * O que NUNCA faz: guardar o texto ou o autor do comentário (INV-004), responder, ou decidir. Quem propõe é o vigia social (agendador); quem
 * responde é o executor X3. Corpo assinado fora do formato não é recusado (a Meta desligaria a assinatura): vira um aviso de saúde por dia.
 */
import { ForbiddenError, UnauthorizedError } from '@homefy/core';
import { withTransaction, type Pool } from '@homefy/db';
import type { FastifyInstance, FastifyRequest } from 'fastify';
import { META_SIGNATURE_HEADER } from '../../connectors/meta-social/version';
import {
  parseMetaWebhook,
  verifyMetaSignature,
  type MatchedComment,
  type MetaWebhookOutcome,
} from '../../connectors/meta-social/webhook';
import { emit } from '../../ledger/emit';
import { uuidv7 } from '@homefy/core';
import type { Queryable } from '@homefy/db';
import { limitBy, type RateLimiter } from '../rate-limit';

export interface MetaWebhookDeps {
  /** Pool do papel `api_rw`: grava o comentário e o evento. */
  pool: Pool;
  /** A chave secreta do app. Contém segredo: nunca registrar. `null`: não conectada (ADR-053): todo POST é recusado. */
  appSecret: string | null;
  /** O token da verificação do endpoint. `null`: não conectado: a verificação é recusada. */
  verifyToken: string | null;
  /** As palavras que disparam o direct (`knowledge/ops/social.yaml`, lido no boot da API). */
  keywords: () => readonly string[];
  limiter: RateLimiter;
  clock?: () => Date;
}

const MAX_BODY_BYTES = 1_048_576;
const MAX_CHALLENGE_LENGTH = 200;

const header = (request: FastifyRequest, name: string): string | undefined => {
  const value = request.headers[name];
  return typeof value === 'string' ? value : undefined;
};

/** Grava um comentário que casou. Repetido (a Meta reentregou): nada muda, nenhum segundo evento. */
async function storeComment(
  tx: Queryable,
  comment: MatchedComment,
  receivedAt: Date,
): Promise<boolean> {
  const id = uuidv7();
  const inserted = await tx.query(
    `INSERT INTO social_comments (id, platform, comment_id, post_id, ad_id, commented_at, received_at)
     VALUES ($1, $2, $3, $4, $5, $6, $7)
     ON CONFLICT (platform, comment_id) DO NOTHING`,
    [
      id,
      comment.platform,
      comment.commentId,
      comment.postId,
      comment.adId,
      comment.commentedAt,
      receivedAt,
    ],
  );
  if (inserted.rowCount === 0) return false;
  await emit(tx, {
    type: 'social.comment.received',
    subject: { type: 'social_comment', id },
    actor: 'meta',
    payload: {
      commentId: id,
      platform: comment.platform,
      postId: comment.postId,
      adId: comment.adId,
    },
    idempotencyKey: `meta:comment:${comment.platform}:${comment.commentId}`,
  });
  return true;
}

export function registerMetaWebhookRoutes(app: FastifyInstance, deps: MetaWebhookDeps): void {
  const clock = deps.clock ?? (() => new Date());

  app.register((scope, _options, done) => {
    // Escopo próprio: só aqui o JSON chega como Buffer (a assinatura é do byte exato).
    scope.addContentTypeParser(
      'application/json',
      { parseAs: 'buffer', bodyLimit: MAX_BODY_BYTES },
      (_request, body, parsed) => parsed(null, body),
    );

    scope.get(
      '/webhooks/meta',
      { onRequest: limitBy(deps.limiter, 'meta-webhook') },
      async (request, reply) => {
        const query = request.query as Record<string, unknown>;
        const mode = query['hub.mode'];
        const token = query['hub.verify_token'];
        const challenge = query['hub.challenge'];
        if (
          deps.verifyToken === null ||
          mode !== 'subscribe' ||
          typeof token !== 'string' ||
          token !== deps.verifyToken ||
          typeof challenge !== 'string' ||
          challenge === '' ||
          challenge.length > MAX_CHALLENGE_LENGTH
        ) {
          request.log.warn('verificação do webhook da Meta recusada');
          throw new ForbiddenError('webhook.verify_failed', 'verificação recusada');
        }
        return reply.code(200).type('text/plain; charset=utf-8').send(challenge);
      },
    );

    scope.post(
      '/webhooks/meta',
      { bodyLimit: MAX_BODY_BYTES, onRequest: limitBy(deps.limiter, 'meta-webhook') },
      async (request, reply) => {
        if (deps.appSecret === null) {
          request.log.warn('webhook da Meta recusado: a chave do app não está conectada');
          throw new UnauthorizedError('webhook.not_configured', 'webhook da Meta não conectado');
        }
        const raw = Buffer.isBuffer(request.body) ? request.body : Buffer.alloc(0);
        if (!verifyMetaSignature(raw, header(request, META_SIGNATURE_HEADER), deps.appSecret)) {
          request.log.warn('webhook da Meta recusado: assinatura inválida');
          throw new UnauthorizedError('webhook.bad_signature', 'assinatura do webhook inválida');
        }

        const now = clock();
        let outcome: MetaWebhookOutcome;
        try {
          outcome = parseMetaWebhook(JSON.parse(raw.toString('utf8')) as unknown, {
            keywords: deps.keywords(),
            now,
          });
        } catch {
          outcome = { kind: 'malformed' };
        }

        if (outcome.kind === 'malformed') {
          await withTransaction(deps.pool, (tx) =>
            emit(tx, {
              type: 'health.degraded',
              subject: { type: 'component', id: 'meta-webhook' },
              actor: 'system',
              payload: {
                component: 'meta-webhook',
                detail: 'o corpo do webhook da Meta não bate com o formato esperado (Graph v26.0)',
              },
              // No máximo um aviso por dia: um formato quebrado não pode inundar o Ledger.
              idempotencyKey: `health:meta-webhook:${now.toISOString().slice(0, 10)}`,
            }),
          );
          request.log.warn('webhook da Meta fora do formato: aviso de saúde registrado');
          return reply.code(200).send({});
        }

        const matched = outcome.matched;
        const stored =
          matched.length === 0
            ? 0
            : await withTransaction(deps.pool, async (tx) => {
                let count = 0;
                for (const comment of matched) if (await storeComment(tx, comment, now)) count += 1;
                return count;
              });
        request.log.info(
          { matched: matched.length, stored, skipped: outcome.skipped },
          'webhook da Meta recebido',
        );
        return reply.code(200).send({});
      },
    );
    done();
  });
}
