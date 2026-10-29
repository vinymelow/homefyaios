/**
 * "Testar conexão" da chave da Anthropic (M11, T-1118; ADR-053): `GET /v1/models?limit=1` com a versão FIXADA da API (INV-007). Lista modelos:
 * não roda modelo, não gasta token. O que a Anthropic devolve é dado não confiável (INV-004): só a forma é conferida.
 */
import { z } from 'zod';

export const ANTHROPIC_API_ORIGIN = 'https://api.anthropic.com' as const;
/** A versão fixada da API (cabeçalho `anthropic-version`). */
export const ANTHROPIC_API_VERSION = '2023-06-01' as const;
export const ANTHROPIC_MODELS_PATH = '/v1/models?limit=1' as const;

export const AnthropicModelsResponse = z.object({
  data: z.array(z.object({ id: z.string().min(1) })),
});

export type FetchLike = (url: string, init: RequestInit) => Promise<Response>;

export async function checkAnthropicKey(options: {
  key: string;
  origin?: string;
  fetch?: FetchLike;
  timeoutMs?: number;
}): Promise<{ ok: boolean; message: string }> {
  const call = options.fetch ?? ((url, init) => fetch(url, init));
  const res = await call(`${options.origin ?? ANTHROPIC_API_ORIGIN}${ANTHROPIC_MODELS_PATH}`, {
    method: 'GET',
    headers: {
      'x-api-key': options.key,
      'anthropic-version': ANTHROPIC_API_VERSION,
      accept: 'application/json',
    },
    signal: AbortSignal.timeout(options.timeoutMs ?? 10_000),
    redirect: 'error',
  });
  if (res.status === 401 || res.status === 403) {
    return { ok: false, message: 'A Anthropic recusou a chave.' };
  }
  if (!res.ok) return { ok: false, message: `A Anthropic respondeu ${res.status}.` };
  const body = AnthropicModelsResponse.safeParse(await res.json().catch(() => null));
  return body.success
    ? { ok: true, message: 'A Anthropic respondeu: a chave vale (nenhum modelo rodou).' }
    : { ok: false, message: 'A Anthropic respondeu de um jeito inesperado.' };
}

/** A Anthropic FALSA, dentro do processo (INV-013): confere só o formato da chave, sem rede. */
export function fakeAnthropicCheck(key: string): { ok: boolean; message: string } {
  return key.startsWith('invalid')
    ? { ok: false, message: 'A Anthropic recusou a chave.' }
    : {
        ok: true,
        message: 'A Anthropic (falsa) respondeu: a chave chegou ao processo dos agentes.',
      };
}
