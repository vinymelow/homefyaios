/**
 * `Idempotency-Key` (IMPLEMENTATION.md §11.1): todo POST do Jarvis que muda estado envia a chave; o servidor guarda
 * a resposta por 24 horas. Repetir a chave com o MESMO pedido devolve a resposta guardada, sem executar de novo;
 * repetir com pedido DIFERENTE é erro (409), nunca uma execução silenciosa do pedido errado.
 *
 * A execução e o registro da resposta acontecem na MESMA transação, sob um trava consultiva por chave: dois
 * pedidos simultâneos com a mesma chave se enfileiram, e o segundo encontra a resposta do primeiro.
 */
import { createHash } from 'node:crypto';
import { ConflictError, ValidationError } from '@homefy/core';
import { withTransaction, type Pool, type PoolClient } from '@homefy/db';
import type { FastifyReply, FastifyRequest } from 'fastify';

const KEY_FORMAT = /^[\x21-\x7E]{8,200}$/; // ASCII visível, 8 a 200 caracteres (CHECK da tabela)
const RETENTION_HOURS = 24;

export interface IdempotentOutcome {
  status: number;
  body: unknown;
}

/** JSON com chaves em ordem fixa: o mesmo pedido gera sempre o mesmo hash. */
export function stableStringify(value: unknown): string {
  if (value === null || typeof value !== 'object') return JSON.stringify(value) ?? 'null';
  if (Array.isArray(value)) return `[${value.map(stableStringify).join(',')}]`;
  const entries = Object.entries(value as Record<string, unknown>)
    .filter(([, v]) => v !== undefined)
    .sort(([a], [b]) => (a < b ? -1 : a > b ? 1 : 0));
  return `{${entries.map(([k, v]) => `${JSON.stringify(k)}:${stableStringify(v)}`).join(',')}}`;
}

const requestHash = (route: string, body: unknown): string =>
  createHash('sha256')
    .update(`${route}\n${stableStringify(body)}`)
    .digest('hex');

/**
 * Executa `handler` uma única vez por chave. `route` identifica a rota (ex.: `POST /api/killswitch`) e entra no hash.
 */
export async function runIdempotent(
  pool: Pool,
  request: FastifyRequest,
  reply: FastifyReply,
  route: string,
  body: unknown,
  handler: (tx: PoolClient) => Promise<IdempotentOutcome>,
): Promise<FastifyReply> {
  const key = request.headers['idempotency-key'];
  if (typeof key !== 'string' || !KEY_FORMAT.test(key)) {
    throw new ValidationError(
      'idempotency.key_required',
      'Envie o cabeçalho Idempotency-Key (8 a 200 caracteres ASCII).',
    );
  }
  const hash = requestHash(route, body);

  const { outcome, replayed } = await withTransaction(pool, async (tx) => {
    await tx.query('SELECT pg_advisory_xact_lock(hashtextextended($1, 0))', [`idem:${key}`]);
    const { rows } = await tx.query<{
      route: string;
      request_hash: string;
      status: number;
      body: unknown;
    }>(
      'SELECT route, request_hash, status, body FROM api_idempotency WHERE key = $1 AND expires_at > now()',
      [key],
    );
    const stored = rows[0];
    if (stored) {
      if (stored.route !== route || stored.request_hash !== hash) {
        throw new ConflictError(
          'idempotency.key_reused',
          'Esta Idempotency-Key já foi usada com um pedido diferente.',
        );
      }
      return {
        outcome: { status: stored.status, body: stored.body } as IdempotentOutcome,
        replayed: true,
      };
    }

    // Limpeza oportunista do que venceu (a tabela nunca cresce sem limite) e da própria chave, se vencida.
    await tx.query(
      `DELETE FROM api_idempotency WHERE key = $1 OR key IN
         (SELECT key FROM api_idempotency WHERE expires_at <= now() LIMIT 50)`,
      [key],
    );
    const result = await handler(tx);
    await tx.query(
      `INSERT INTO api_idempotency (key, route, request_hash, status, body, expires_at)
       VALUES ($1, $2, $3, $4, $5::jsonb, now() + make_interval(hours => $6))`,
      [key, route, hash, result.status, JSON.stringify(result.body ?? null), RETENTION_HOURS],
    );
    return { outcome: result, replayed: false };
  });

  if (replayed) void reply.header('Idempotency-Replayed', 'true');
  void reply.code(outcome.status);
  return outcome.status === 204 || outcome.body === null ? reply.send() : reply.send(outcome.body);
}
