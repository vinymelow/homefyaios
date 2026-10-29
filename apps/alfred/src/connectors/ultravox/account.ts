/**
 * "Testar conexão" da Ultravox (M11, T-1116; ADR-052): `GET /api/accounts/me` com a chave em `X-API-Key`. Não cria chamada nem gasta minuto.
 * O que a Ultravox devolve é dado não confiável (INV-004): só a forma é conferida, e a frase para o dono é do Alfred.
 */
import { z } from 'zod';
import { ULTRAVOX_API_ORIGIN } from './version';

export const ULTRAVOX_ACCOUNT_PATH = '/api/accounts/me' as const;

/** A forma fixada (escrita a partir da documentação; a primeira conferência real é do dono, como a das chamadas). */
export const UltravoxAccountResponse = z.object({ accountId: z.string().min(1) });

export type FetchLike = (url: string, init: RequestInit) => Promise<Response>;

export async function checkUltravoxKey(options: {
  key: string;
  origin?: string;
  fetch?: FetchLike;
  timeoutMs?: number;
}): Promise<{ ok: boolean; message: string }> {
  const call = options.fetch ?? ((url, init) => fetch(url, init));
  const res = await call(`${options.origin ?? ULTRAVOX_API_ORIGIN}${ULTRAVOX_ACCOUNT_PATH}`, {
    method: 'GET',
    headers: { 'x-api-key': options.key, accept: 'application/json' },
    signal: AbortSignal.timeout(options.timeoutMs ?? 10_000),
    redirect: 'error',
  });
  if (res.status === 401 || res.status === 403) {
    return { ok: false, message: 'A Ultravox recusou a chave.' };
  }
  if (!res.ok) return { ok: false, message: `A Ultravox respondeu ${res.status}.` };
  const body = UltravoxAccountResponse.safeParse(await res.json().catch(() => null));
  return body.success
    ? { ok: true, message: 'A Ultravox respondeu: a conta existe e a chave vale.' }
    : { ok: false, message: 'A Ultravox respondeu de um jeito inesperado.' };
}
