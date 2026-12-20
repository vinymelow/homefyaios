/**
 * O webhook de comentários da Meta (M15; ADR-073 ponto 3; T-1605; INV-004, INV-011):
 *
 *   GET  /webhooks/meta/social   o aperto de mão da assinatura (`hub.mode=subscribe` + o token de verificação): devolve `hub.challenge`
 *   POST /webhooks/meta/social   os comentários novos do Instagram e da Página
 *
 * Público pela borda, autenticado pela assinatura `x-hub-signature-256` (HMAC com o segredo do app, conferido em tempo constante sobre o
 * corpo BRUTO), FORA de /api (sem sessão nem CSRF). O que a rota faz, e o que NUNCA faz:
 *  1. sem o segredo do app conectado, ou com a assinatura errada: 401, e nada é lido nem gravado;
 *  2. só comentários da NOSSA Página e da NOSSA conta do Instagram entram (o resto é ignorado);
 *  3. cada comentário novo vira uma linha em `social_comments` (o texto NÃO: só se bateu com a palavra; quem comentou vira um hash) e um
 *     `social.comment.received`, na mesma transação. O mesmo comentário entregue duas vezes é uma linha e um evento só;
 *  4. o que bateu com a palavra é enfileirado para o X6 (na mesma transação). A DM, as guardas (post ligado, janela, teto do dia) e a
 *     resposta pública são do executor: a API não tem credencial de escrita nem decide o envio (INV-001, INV-002);
 *  5. responde 200. Corpo fora do contrato não é recusado (a Meta desligaria o webhook): vira um aviso de saúde, no máximo um por dia.
 *
 * O texto do comentário e o id de quem comentou nunca vão ao log nem ao Ledger.
 */
import { timingSafeEqual } from 'node:crypto';
import { UnauthorizedError } from '@homefy/core';
import { withTransaction, type Pool, type PoolClient } from '@homefy/db';
import type { FastifyInstance, FastifyRequest } from 'fastify';
import {
  MetaWebhookShapeError,
  commenterHashOf,
  parseMetaComments,
  verifyMetaSignature,
  type NormalizedComment,
} from '../../connectors/meta-social/webhook';
import { META_SIGNATURE_HEADER } from '../../connectors/meta-social/version';
import { emit } from '../../ledger/emit';
import type { JobQueue } from '../../lib/queue';
import type { SocialConfig } from '../../social/config';
import type { MetaSocialWebhookConfig } from '../../social/env';
import { matchesKeyword } from '../../social/keyword';
import { X6_QUEUE, x6SingletonKey } from '../../social/queues';
import { limitBy, type RateLimiter } from '../rate-limit';

export interface MetaSocialWebhookDeps {
  /** Pool do papel `api_rw`: grava o comentário, o evento e o job. */
  pool: Pool;
  /** `null` = webhook desligado (falta o segredo, o token de verificação ou a Página). Contém segredo: nunca registrar. */
  meta: MetaSocialWebhookConfig | null;
  /** As palavras de `knowledge/ops/social.yaml`. */
  social: Pick<SocialConfig, 'keywords'>;
  /** A fila. Ausente: o comentário fica gravado e a varredura do X6 o acha (nada se perde). */
  jobs?: JobQueue | null;
  /** Teto por IP (a Meta entrega de poucos IPs; um IP que inunda é outra coisa). */
  limiter: RateLimiter;
  clock?: () => Date;
}

export interface MetaSocialWebhookResult {
  received: number;
  matched: number;
  duplicates: number;
  ignored: number;
  skipped?: 'malformed';
}

const PATH = '/webhooks/meta/social';
/** 50 entradas × 50 mudanças com texto de 5 mil caracteres cabem folgadas. */
const MAX_BODY_BYTES = 1_048_576;
/** O desafio só é ecoado se for curto e sem nada que um navegador interprete. */
const CHALLENGE_FORMAT = /^[A-Za-z0-9_-]{1,128}$/;

const header = (request: FastifyRequest, name: string): string | undefined => {
  const value = request.headers[name];
  return typeof value === 'string' ? value : undefined;
};

const sameSecret = (given: string | undefined, expected: string): boolean => {
  if (given === undefined) return false;
  const a = Buffer.from(given);
  const b = Buffer.from(expected);
  return a.length === b.length && timingSafeEqual(a, b);
};

async function store(
  tx: PoolClient,
  comments: readonly NormalizedComment[],
  deps: { appSecret: string; keywords: readonly string[]; jobs: JobQueue | null },
) {
  const counts = { received: 0, matched: 0, duplicates: 0 };
  for (const c of comments) {
    const matched = matchesKeyword(c.text, deps.keywords);
    const { rowCount } = await tx.query(
      `INSERT INTO social_comments (platform, comment_id, post_id, commenter_hash, matched, commented_at)
       VALUES ($1, $2, $3, $4, $5, $6)
       ON CONFLICT (platform, comment_id) DO NOTHING`,
      [
        c.platform,
        c.commentId,
        c.postId,
        commenterHashOf(c.platform, c.commenterId, deps.appSecret),
        matched,
        c.commentedAt,
      ],
    );
    if (rowCount !== 1) {
      counts.duplicates += 1; // a Meta reentregou: a primeira linha e o primeiro evento valem
      continue;
    }
    await emit(tx, {
      type: 'social.comment.received',
      subject: { type: 'social_comment', id: `${c.platform}:${c.commentId}` },
      actor: 'meta',
      payload: { platform: c.platform, postId: c.postId, commentId: c.commentId, matched },
      idempotencyKey: `meta:comment:${c.platform}:${c.commentId}`,
    });
    counts.received += 1;
    if (!matched) continue;
    counts.matched += 1;
    if (deps.jobs !== null) {
      const job = { platform: c.platform, commentId: c.commentId };
      await deps.jobs.send(X6_QUEUE, job, { tx, singletonKey: x6SingletonKey(job) });
    }
  }
  return counts;
}

export function registerMetaSocialWebhookRoutes(
  app: FastifyInstance,
  deps: MetaSocialWebhookDeps,
): void {
  const clock = deps.clock ?? (() => new Date());

  // O aperto de mão: a Meta manda o token que o dono colou no painel do app; só com ele o desafio volta.
  app.get(
    PATH,
    { onRequest: limitBy(deps.limiter, 'meta-social-webhook') },
    async (request, reply) => {
      const query = request.query as Record<string, unknown>;
      const mode = query['hub.mode'];
      const token = query['hub.verify_token'];
      const challenge = query['hub.challenge'];
      if (
        deps.meta === null ||
        mode !== 'subscribe' ||
        typeof token !== 'string' ||
        !sameSecret(token, deps.meta.verifyToken) ||
        typeof challenge !== 'string' ||
        !CHALLENGE_FORMAT.test(challenge)
      ) {
        request.log.warn('aperto de mão da Meta recusado');
        return reply.code(403).type('text/plain').send('forbidden');
      }
      return reply.code(200).type('text/plain').send(challenge);
    },
  );

  // Escopo próprio: só aqui o JSON chega como Buffer (a assinatura é sobre os bytes exatos).
  app.register((scope, _options, done) => {
    scope.addContentTypeParser(
      'application/json',
      { parseAs: 'buffer', bodyLimit: MAX_BODY_BYTES },
      (_request, body, parsed) => parsed(null, body),
    );

    scope.post(
      PATH,
      { bodyLimit: MAX_BODY_BYTES, onRequest: limitBy(deps.limiter, 'meta-social-webhook') },
      async (request): Promise<MetaSocialWebhookResult> => {
        const meta = deps.meta;
        if (meta === null) {
          // Sem o segredo do app não há como conferir: recusado sem ler o corpo (INV-011).
          request.log.warn('webhook da Meta recusado: o app da Meta não está conectado');
          throw new UnauthorizedError('webhook.not_configured', 'webhook da Meta não conectado');
        }
        const raw = request.body as Buffer;
        if (!verifyMetaSignature(raw, header(request, META_SIGNATURE_HEADER), meta.appSecret)) {
          request.log.warn('webhook da Meta recusado: assinatura inválida');
          throw new UnauthorizedError('webhook.bad_signature', 'assinatura do webhook inválida');
        }

        // Daqui em diante é a Meta de verdade falando: o formato é problema nosso, não dela.
        let comments: NormalizedComment[];
        try {
          comments = parseMetaComments(JSON.parse(raw.toString('utf8')) as unknown, clock());
        } catch (error) {
          const detail =
            error instanceof MetaWebhookShapeError
              ? `campos fora do contrato: ${error.detail}`
              : 'corpo que não é JSON';
          await withTransaction(deps.pool, (tx) =>
            emit(tx, {
              type: 'health.degraded',
              subject: { type: 'component', id: 'meta-social-webhook' },
              actor: 'system',
              payload: {
                component: 'meta-social-webhook',
                detail: `webhook de comentários da Meta: ${detail}`.slice(0, 500),
              },
              // No máximo um aviso por dia: um contrato quebrado não pode inundar o Ledger.
              idempotencyKey: `health:meta-social-webhook:${clock().toISOString().slice(0, 10)}`,
            }),
          );
          request.log.warn('webhook da Meta fora do contrato: aviso de saúde registrado');
          return { received: 0, matched: 0, duplicates: 0, ignored: 0, skipped: 'malformed' };
        }

        // Só a nossa Página e a nossa conta do Instagram: outra conta assinada no mesmo app não dispara DM.
        const ours = new Set([meta.pageId, ...(meta.igUserId === null ? [] : [meta.igUserId])]);
        const mine = comments.filter((c) => ours.has(c.accountId));
        const counts = await withTransaction(deps.pool, (tx) =>
          store(tx, mine, {
            appSecret: meta.appSecret,
            keywords: deps.social.keywords,
            jobs: deps.jobs ?? null,
          }),
        );
        const result = { ...counts, ignored: comments.length - mine.length };
        // Só as contagens: nunca o texto, quem comentou nem os ids.
        request.log.info(result, 'webhook da Meta tratado');
        return result;
      },
    );
    done();
  });
}
