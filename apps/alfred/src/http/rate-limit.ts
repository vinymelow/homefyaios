/**
 * Limitador de ritmo em memória (janela deslizante), para as rotas SEM sessão (`/auth/login`, `/auth/register`).
 * Um único processo de API atende o operador; se um dia houver várias instâncias, o limite vale por instância,
 * o que continua protegendo (cada uma limita o que vê).
 */
import type { FastifyReply, FastifyRequest } from 'fastify';
import { problemFor, sendProblem } from './problem';

export interface RateLimiter {
  /** Registra uma tentativa de `key` e diz se ela passa. */
  hit(key: string): { allowed: boolean; retryAfterSeconds: number };
}

export function createRateLimiter(options: {
  windowMs: number;
  max: number;
  now?: () => number;
}): RateLimiter {
  const now = options.now ?? Date.now;
  const hits = new Map<string, number[]>();
  return {
    hit(key) {
      const t = now();
      const recent = (hits.get(key) ?? []).filter((at) => t - at < options.windowMs);
      if (recent.length >= options.max) {
        hits.set(key, recent);
        const oldest = recent[0] as number;
        return {
          allowed: false,
          retryAfterSeconds: Math.max(1, Math.ceil((options.windowMs - (t - oldest)) / 1000)),
        };
      }
      recent.push(t);
      hits.set(key, recent);
      if (hits.size > 1_000) {
        for (const [k, v] of hits) if (v.every((at) => t - at >= options.windowMs)) hits.delete(k);
      }
      return { allowed: true, retryAfterSeconds: 0 };
    },
  };
}

/** Hook `onRequest` que responde 429 em problem+json quando o IP passa do limite. */
export function limitBy(limiter: RateLimiter, scope: string) {
  return async (
    request: FastifyRequest,
    reply: FastifyReply,
  ): Promise<FastifyReply | undefined> => {
    const result = limiter.hit(`${scope}:${request.ip}`);
    if (result.allowed) return undefined;
    return sendProblem(
      request,
      reply,
      problemFor(429, 'rate_limited', 'Muitas tentativas', {
        detail: `Tente de novo em ${result.retryAfterSeconds} s.`,
        retryAfterSeconds: result.retryAfterSeconds,
      }),
    );
  };
}
