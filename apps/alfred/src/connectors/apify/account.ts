/**
 * "Testar conexão" da Apify (M11, T-1116; ADR-045 ponto 8): `GET /v2/users/me` com o token de LEITURA. Não roda ator, não gasta crédito, não
 * escreve nada (INV-001). O que a Apify devolve é dado não confiável (INV-004): só a forma é conferida, e a frase para o dono é do Alfred.
 */
import { z } from 'zod';
import { APIFY_API_ORIGIN, APIFY_USER_PATH } from './version';

/** A forma fixada da resposta (só o que importa: a conta existe). Campo a mais é ignorado. */
export const ApifyUserResponse = z.object({
  data: z.object({ id: z.string().min(1), username: z.string().min(1).optional() }),
});

export type FetchLike = (url: string, init: RequestInit) => Promise<Response>;

export interface AccountCheck {
  ok: boolean;
  message: string;
}

export async function checkApifyToken(options: {
  token: string;
  origin?: string;
  fetch?: FetchLike;
  timeoutMs?: number;
}): Promise<AccountCheck> {
  const call = options.fetch ?? ((url, init) => fetch(url, init));
  const res = await call(`${options.origin ?? APIFY_API_ORIGIN}${APIFY_USER_PATH}`, {
    method: 'GET',
    headers: { authorization: `Bearer ${options.token}`, accept: 'application/json' },
    signal: AbortSignal.timeout(options.timeoutMs ?? 10_000),
    redirect: 'error',
  });
  if (res.status === 401 || res.status === 403) {
    return { ok: false, message: 'A Apify recusou o token.' };
  }
  if (!res.ok) return { ok: false, message: `A Apify respondeu ${res.status}.` };
  const body = ApifyUserResponse.safeParse(await res.json().catch(() => null));
  return body.success
    ? { ok: true, message: 'A Apify respondeu: a conta existe e o token lê.' }
    : { ok: false, message: 'A Apify respondeu de um jeito inesperado.' };
}

/** A Apify FALSA, dentro do processo (INV-013): confere só o formato do token, sem rede. */
export function fakeApifyCheck(token: string): AccountCheck {
  return token.startsWith('invalid')
    ? { ok: false, message: 'A Apify recusou o token.' }
    : { ok: true, message: 'A Apify (falsa) respondeu: o token chegou ao processo dos agentes.' };
}
