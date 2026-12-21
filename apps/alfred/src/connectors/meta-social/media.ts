/**
 * Achar o id de um Reel do Instagram pelo código do link (M15; G-243; ADR-073 ponto 2). O link que o dono cola (`instagram.com/reel/<código>/`)
 * não traz o id da Graph API; o id sai da lista de mídias da conta: `GET /{ig-user-id}/media?fields=id,shortcode`, página a página, até achar o
 * código ou passar do teto de varredura (`social.yaml`, `resolve_scan_limit`).
 *
 * Só LEITURA, mas com o token da Página, que só o `alfred-executor` tem (INV-001): por isso mora ao lado do escritor e só o executor o monta.
 * A resposta da Meta é dado não confiável (INV-004): só `id` e `shortcode` são lidos, conferidos pela forma; o resto é ignorado. Versão fixada
 * junto com o envio (`version.ts`, INV-007).
 */
import { z } from 'zod';
import { MetaObjectId } from '@homefy/contracts/social';
import { META_GRAPH_ORIGIN, META_SOCIAL_GRAPH_VERSION } from './version';
import { MetaSocialWriteError, type FetchLike } from './writer';

/** Itens por página pedidos à Meta. */
export const MEDIA_PAGE_SIZE = 50 as const;

/** A forma fixada de uma página da lista de mídias. Campo a mais é ignorado; item fora da forma derruba a página (INV-007). */
export const MetaMediaPage = z.object({
  data: z
    .array(
      z.object({
        id: MetaObjectId,
        shortcode: z
          .string()
          .regex(/^[A-Za-z0-9_-]{1,64}$/)
          .optional(),
      }),
    )
    .max(MEDIA_PAGE_SIZE),
  paging: z
    .object({
      cursors: z
        .object({
          after: z
            .string()
            .regex(/^[A-Za-z0-9_=-]{1,512}$/)
            .optional(),
        })
        .optional(),
      next: z.string().optional(),
    })
    .optional(),
});

export interface MetaSocialMediaLookup {
  readonly mode: 'real' | 'fake';
  /** O id do post com este código, ou `null` se não estiver entre os `maxScan` mais recentes. Falha da Meta = `MetaSocialWriteError`. */
  findByShortcode(shortcode: string, maxScan: number): Promise<string | null>;
}

export function createMetaSocialMediaLookup(options: {
  igUserId: string;
  pageToken: string;
  fetch?: FetchLike;
  timeoutMs?: number;
  /** A Meta FALSA de rede (`fake-meta-social`; INV-013), como no escritor. */
  fakeOrigin?: string;
}): MetaSocialMediaLookup {
  const call = options.fetch ?? ((url, init) => fetch(url, init));
  const origin = options.fakeOrigin ?? META_GRAPH_ORIGIN;
  const page = async (after: string | null): Promise<z.infer<typeof MetaMediaPage>> => {
    const query = new URLSearchParams({ fields: 'id,shortcode', limit: String(MEDIA_PAGE_SIZE) });
    if (after !== null) query.set('after', after);
    let res: Response;
    try {
      res = await call(
        `${origin}/${META_SOCIAL_GRAPH_VERSION}/${options.igUserId}/media?${query.toString()}`,
        {
          method: 'GET',
          headers: { authorization: `Bearer ${options.pageToken}`, accept: 'application/json' },
          signal: AbortSignal.timeout(options.timeoutMs ?? 15_000),
          redirect: 'error',
        },
      );
    } catch {
      throw new MetaSocialWriteError('unavailable', null);
    }
    if (res.status === 401 || res.status === 403)
      throw new MetaSocialWriteError('unauthorized', res.status);
    if (res.status >= 500 || res.status === 429)
      throw new MetaSocialWriteError('unavailable', res.status);
    if (!res.ok) throw new MetaSocialWriteError('rejected', res.status);
    const parsed = MetaMediaPage.safeParse(await res.json().catch(() => null));
    if (!parsed.success) throw new MetaSocialWriteError('unexpected', res.status);
    return parsed.data;
  };
  return {
    mode: options.fakeOrigin === undefined ? 'real' : 'fake',
    async findByShortcode(shortcode, maxScan) {
      let after: string | null = null;
      let seen = 0;
      while (seen < maxScan) {
        const current = await page(after);
        const hit = current.data.find((m) => m.shortcode === shortcode);
        if (hit) return hit.id;
        seen += current.data.length;
        const next =
          current.paging?.next !== undefined ? (current.paging.cursors?.after ?? null) : null;
        if (next === null || current.data.length === 0) return null;
        after = next;
      }
      return null;
    },
  };
}

/** A lista FALSA dentro do processo (INV-013): o teste diz quais mídias a conta tem. */
export function createFakeMetaSocialMediaLookup(
  media: { id: string; shortcode: string }[] = [],
): MetaSocialMediaLookup & {
  media: { id: string; shortcode: string }[];
  failNext: MetaSocialWriteError | null;
} {
  const lookup = {
    mode: 'fake' as const,
    media,
    failNext: null as MetaSocialWriteError | null,
    async findByShortcode(shortcode: string, maxScan: number) {
      if (lookup.failNext) {
        const error = lookup.failNext;
        lookup.failNext = null;
        throw error;
      }
      return lookup.media.slice(0, maxScan).find((m) => m.shortcode === shortcode)?.id ?? null;
    },
  };
  return lookup;
}
