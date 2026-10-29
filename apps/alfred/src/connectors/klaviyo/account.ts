/**
 * "Testar conexão" do Klaviyo (M11, T-1118; ADR-053; ADR-045 ponto 8): `GET /api/accounts/` com a chave privada e a revisão FIXADA da API
 * (INV-007). Só lê a conta: não cria perfil, lista, campanha nem fluxo (o A9 só escreve rascunhos que o dono cola, G-179). O que o Klaviyo
 * devolve é dado não confiável (INV-004): só a forma é conferida, e a frase para o dono é do Alfred.
 */
import { z } from 'zod';

export const KLAVIYO_API_ORIGIN = 'https://a.klaviyo.com' as const;
/** A revisão fixada da API do Klaviyo (cabeçalho `revision`). Trocar é uma decisão com teste de contrato (INV-007). */
export const KLAVIYO_API_REVISION = '2024-10-15' as const;
export const KLAVIYO_ACCOUNTS_PATH = '/api/accounts/' as const;

/** A forma fixada (JSON:API): pelo menos uma conta com id. Campo a mais é ignorado. */
export const KlaviyoAccountsResponse = z.object({
  data: z.array(z.object({ type: z.literal('account'), id: z.string().min(1) })).min(1),
});

export type FetchLike = (url: string, init: RequestInit) => Promise<Response>;

export async function checkKlaviyoKey(options: {
  key: string;
  origin?: string;
  fetch?: FetchLike;
  timeoutMs?: number;
}): Promise<{ ok: boolean; message: string }> {
  const call = options.fetch ?? ((url, init) => fetch(url, init));
  const res = await call(`${options.origin ?? KLAVIYO_API_ORIGIN}${KLAVIYO_ACCOUNTS_PATH}`, {
    method: 'GET',
    headers: {
      authorization: `Klaviyo-API-Key ${options.key}`,
      revision: KLAVIYO_API_REVISION,
      accept: 'application/vnd.api+json',
    },
    signal: AbortSignal.timeout(options.timeoutMs ?? 10_000),
    redirect: 'error',
  });
  if (res.status === 401 || res.status === 403) {
    return { ok: false, message: 'O Klaviyo recusou a chave.' };
  }
  if (!res.ok) return { ok: false, message: `O Klaviyo respondeu ${res.status}.` };
  const body = KlaviyoAccountsResponse.safeParse(await res.json().catch(() => null));
  return body.success
    ? { ok: true, message: 'O Klaviyo respondeu: a conta existe e a chave lê.' }
    : { ok: false, message: 'O Klaviyo respondeu de um jeito inesperado.' };
}

/** O Klaviyo FALSO, dentro do processo (INV-013): confere só o formato da chave, sem rede. */
export function fakeKlaviyoCheck(key: string): { ok: boolean; message: string } {
  return key.startsWith('invalid')
    ? { ok: false, message: 'O Klaviyo recusou a chave.' }
    : { ok: true, message: 'O Klaviyo (falso) respondeu: a chave chegou ao executor.' };
}
