/**
 * A biblioteca de ativos na API (M5b, T-530; ADR-046 ponto 7; G-162; IMPLEMENTATION.md §10.9): só LEITURA do que os agentes produziram.
 *
 *   GET /api/library                              a lista (páginas, imagens e vídeos), com as contagens das abas
 *   GET /api/library/pages/:id                    o HTML de uma versão da página, sanitizado (código e preview)
 *   GET /api/library/pages/:id/download           a página como arquivo `.html` (Content-Disposition: attachment)
 *
 *   GET /api/library/assets/:id/media             a imagem (o proxy dos ativos; `?download=1` = anexo)
 *
 * O download do vídeo é do proxy que já existe (`GET /api/creatives/:id/media?download=1`). O HTML sai SEMPRE passado de novo pelo
 * sanitizador (G-44; INV-004): o que o Jarvis põe no `iframe sandbox=""` e o que o dono baixa não confiam no que está no banco. O nome
 * do arquivo vem de um slug ASCII do título do produto, nunca do dado cru.
 */
import { HtmlFragment } from '@homefy/contracts/agents';
import { LibraryListResponse, LibraryPageDetail, LibraryQuery } from '@homefy/contracts';
import { NotFoundError } from '@homefy/core';
import type { Pool } from '@homefy/db';
import { sanitizeHtml } from '@homefy/html';
import type { FastifyInstance } from 'fastify';
import { z } from 'zod';
import { Readable } from 'node:stream';
import { PAGE_ASSET_MEDIA_TYPES, type PageAssetMediaType } from '@homefy/contracts';
import { ExternalServiceError } from '@homefy/core';
import { isMediaStoreError } from '../../connectors/storage/errors';
import { keyOfAssetUri } from '../../connectors/storage/key';
import type { MediaReader } from '../../connectors/storage/types';
import { attachment, slugify } from '../../lib/filename';
import { problemFor, sendProblem } from '../problem';

export interface LibraryRouteDeps {
  pool: Pool;
  /** O leitor do armazenamento (só leitura): o proxy das imagens. `null` = não configurado, a rota responde 503. */
  media?: MediaReader | null;
}

/** A extensão do arquivo baixado, por tipo (lista fechada; o tipo vem do banco, nunca do armazenamento). */
const EXTENSION: Record<PageAssetMediaType, string> = {
  'image/png': 'png',
  'image/jpeg': 'jpg',
  'image/webp': 'webp',
  'image/gif': 'gif',
};

const iso = (d: Date): string => d.toISOString();

interface PageRow {
  id: string;
  product_id: string;
  title: string;
  version: number;
  status: string;
  created_at: Date;
  simulated: boolean;
  content: unknown;
}

const PAGE_SQL = `SELECT a.id, a.product_id, p.title, a.version, a.status, a.created_at, a.content,
                         (t.id IS NULL OR t.sdk_session_id IS NULL) AS simulated
                    FROM artifacts a
                    JOIN products p ON p.id = a.product_id
                    LEFT JOIN agent_tasks t ON t.id = a.produced_by_task`;

/** O HTML de um artefato `html`, já sanitizado; `null` se o conteúdo não é um fragmento válido. */
function cleanHtml(content: unknown): string | null {
  const fragment = HtmlFragment.safeParse(content);
  return fragment.success ? sanitizeHtml(fragment.data.html).html : null;
}

export function registerLibraryRoutes(api: FastifyInstance, deps: LibraryRouteDeps): void {
  const { pool } = deps;
  const media = deps.media ?? null;

  api.get('/library', async (request) => {
    const query = LibraryQuery.parse(request.query);
    const product = query.product ?? null;

    const counts = await pool.query<{ pages: number; videos: number; images: number }>(
      `SELECT (SELECT count(*)::int FROM artifacts WHERE kind = 'html' AND ($1::uuid IS NULL OR product_id = $1)) AS pages,
              (SELECT count(*)::int FROM creatives
                WHERE media_uri IS NOT NULL AND ($1::uuid IS NULL OR product_id = $1)) AS videos,
              (SELECT count(*)::int FROM page_assets
                WHERE media_uri IS NOT NULL AND ($1::uuid IS NULL OR product_id = $1)) AS images`,
      [product],
    );

    const items: LibraryListResponse['items'] = [];
    if (query.type === undefined || query.type === 'page') {
      const { rows } = await pool.query<PageRow>(
        `${PAGE_SQL}
          WHERE a.kind = 'html' AND ($1::uuid IS NULL OR a.product_id = $1)
          ORDER BY a.created_at DESC, a.id DESC LIMIT $2`,
        [product, query.limit],
      );
      for (const r of rows) {
        const html = cleanHtml(r.content);
        items.push({
          kind: 'page',
          id: r.id,
          productId: r.product_id,
          productTitle: r.title,
          createdAt: iso(r.created_at),
          simulated: r.simulated,
          version: r.version,
          status: r.status,
          bytes: html === null ? 0 : Buffer.byteLength(html, 'utf8'),
        });
      }
    }
    if (query.type === undefined || query.type === 'video') {
      const { rows } = await pool.query<{
        id: string;
        product_id: string;
        title: string;
        name: string;
        status: string;
        created_at: Date;
        media_bytes: string | null;
        ai_generated: boolean;
        provider: string;
      }>(
        `SELECT c.id, c.product_id, p.title, c.name, c.status, c.created_at, c.media_bytes::text AS media_bytes,
                c.ai_generated, c.provider
           FROM creatives c JOIN products p ON p.id = c.product_id
          WHERE c.media_uri IS NOT NULL AND ($1::uuid IS NULL OR c.product_id = $1)
          ORDER BY c.created_at DESC, c.id DESC LIMIT $2`,
        [product, query.limit],
      );
      for (const r of rows) {
        items.push({
          kind: 'video',
          id: r.id,
          productId: r.product_id,
          productTitle: r.title,
          createdAt: iso(r.created_at),
          // O provedor falso (INV-013) é a simulação: nenhum vídeo dele é de verdade.
          simulated: r.provider === 'fake',
          name: r.name,
          status: r.status,
          hasMedia: true,
          bytes: r.media_bytes === null ? null : Number(r.media_bytes),
          aiGenerated: r.ai_generated,
        });
      }
    }
    if (query.type === undefined || query.type === 'image') {
      const { rows } = await pool.query<{
        id: string;
        product_id: string;
        title: string;
        slot: string;
        kind: 'image' | 'infographic' | 'gif';
        status: string;
        created_at: Date;
        provenance: 'authentic' | 'edited' | 'ai_generated';
        media_type: string;
        media_bytes: string;
        media_width: number;
        media_height: number;
        alt: string;
        provider: string;
        cost_usd_micros: string | null;
      }>(
        `SELECT a.id, a.product_id, p.title, a.slot, a.kind, a.status, a.created_at, a.provenance, a.media_type,
                a.media_bytes::text AS media_bytes, a.media_width, a.media_height, a.alt, a.provider,
                a.cost_usd_micros::text AS cost_usd_micros
           FROM page_assets a JOIN products p ON p.id = a.product_id
          WHERE a.media_uri IS NOT NULL AND ($1::uuid IS NULL OR a.product_id = $1)
          ORDER BY a.created_at DESC, a.id DESC LIMIT $2`,
        [product, query.limit],
      );
      for (const r of rows) {
        items.push({
          kind: 'image',
          id: r.id,
          productId: r.product_id,
          productTitle: r.title,
          createdAt: iso(r.created_at),
          // O provedor falso (INV-013) é a simulação: nenhuma imagem dele é de verdade.
          simulated: r.provider === 'fake',
          name: `${slugify(r.title, 'produto', 40)}_${r.slot}`,
          slot: r.slot,
          assetKind: r.kind,
          provenance: r.provenance,
          status: r.status,
          mime: r.media_type,
          bytes: Number(r.media_bytes),
          width: r.media_width,
          height: r.media_height,
          alt: r.alt,
          costUsdMicros: r.cost_usd_micros === null ? null : Number(r.cost_usd_micros),
        });
      }
    }
    items.sort((a, b) => (a.createdAt < b.createdAt ? 1 : a.createdAt > b.createdAt ? -1 : 0));
    return LibraryListResponse.parse({
      items: items.slice(0, query.limit),
      counts: {
        page: counts.rows[0]?.pages ?? 0,
        image: counts.rows[0]?.images ?? 0,
        video: counts.rows[0]?.videos ?? 0,
      },
    });
  });

  const loadPage = async (
    id: string,
  ): Promise<{ row: PageRow; html: string; filename: string }> => {
    const { rows } = await pool.query<PageRow>(`${PAGE_SQL} WHERE a.id = $1 AND a.kind = 'html'`, [
      id,
    ]);
    const row = rows[0];
    if (!row) throw new NotFoundError('library.page_not_found', 'Página não encontrada.');
    const html = cleanHtml(row.content);
    if (html === null) {
      throw new NotFoundError('library.page_unreadable', 'O HTML desta versão não está legível.');
    }
    return { row, html, filename: `${slugify(row.title)}_pagina_v${row.version}.html` };
  };

  api.get('/library/pages/:id', async (request) => {
    const { id } = z.object({ id: z.uuid() }).parse(request.params);
    const { row, html, filename } = await loadPage(id);
    return LibraryPageDetail.parse({
      id: row.id,
      productId: row.product_id,
      productTitle: row.title,
      createdAt: iso(row.created_at),
      simulated: row.simulated,
      version: row.version,
      status: row.status,
      html,
      bytes: Buffer.byteLength(html, 'utf8'),
      filename,
    });
  });

  api.get('/library/pages/:id/download', async (request, reply) => {
    const { id } = z.object({ id: z.uuid() }).parse(request.params);
    const { html, filename } = await loadPage(id);
    // Um arquivo `.html` completo e legível: o fragmento sanitizado dentro de um documento mínimo, sem script, com a CSP que o proíbe.
    const document = `<!doctype html>\n<html lang="en">\n<head>\n<meta charset="utf-8">\n<meta name="viewport" content="width=device-width, initial-scale=1">\n<title>${slugify(filename, 'pagina', 80)}</title>\n</head>\n<body>\n${html}\n</body>\n</html>\n`;
    return reply
      .header('Content-Type', 'text/html; charset=utf-8')
      .header('Content-Disposition', attachment(filename))
      .header('X-Content-Type-Options', 'nosniff')
      .header(
        'Content-Security-Policy',
        "default-src 'none'; img-src https: data:; style-src 'unsafe-inline'; sandbox",
      )
      .header('Cache-Control', 'private, no-store')
      .send(document);
  });

  /**
   * O proxy das imagens (T-538): o navegador nunca vê o endereço do R2. O arquivo é achado pela chave que o X5 gravou em `page_assets.media_uri`
   * (só vale se for EXATAMENTE uma chave de ativo); o tipo que sai é o do BANCO (lista fechada), nunca o que o armazenamento diz; `nosniff` e CSP
   * `sandbox` para o arquivo, aberto numa aba, não executar nada (INV-004). O hash está na chave: o arquivo nunca muda, então ETag forte e cache
   * `private`. Imagem tem teto de bytes, então sai inteira (sem `Range`).
   */
  api.get('/library/assets/:id/media', async (request, reply) => {
    const { id } = z.object({ id: z.uuid() }).parse(request.params);
    const download =
      z.object({ download: z.literal('1').optional() }).parse(request.query).download === '1';
    const { rows } = await pool.query<{
      media_uri: string | null;
      media_sha256: string | null;
      media_bytes: string | null;
      media_type: string | null;
      slot: string;
      title: string;
    }>(
      `SELECT a.media_uri, a.media_sha256, a.media_bytes::text AS media_bytes, a.media_type, a.slot, p.title
         FROM page_assets a JOIN products p ON p.id = a.product_id WHERE a.id = $1`,
      [id],
    );
    const row = rows[0];
    if (!row) throw new NotFoundError('library.asset_not_found', 'Imagem não encontrada.');
    const key = row.media_uri === null ? null : keyOfAssetUri(row.media_uri);
    const total = row.media_bytes === null ? Number.NaN : Number(row.media_bytes);
    const mime = (PAGE_ASSET_MEDIA_TYPES as readonly string[]).includes(row.media_type ?? '')
      ? (row.media_type as PageAssetMediaType)
      : null;
    if (
      key === null ||
      row.media_sha256 === null ||
      mime === null ||
      !Number.isSafeInteger(total) ||
      total < 1
    ) {
      throw new NotFoundError('library.asset_no_media', 'Esta imagem ainda não tem arquivo.');
    }
    if (media === null) {
      return sendProblem(
        request,
        reply,
        problemFor(503, 'library.media_unavailable', 'Armazenamento indisponível', {
          detail: 'O armazenamento das imagens não está configurado neste ambiente.',
        }),
      );
    }
    const etag = `"${row.media_sha256}"`;
    void reply
      .header('Content-Type', mime)
      .header('X-Content-Type-Options', 'nosniff')
      .header('ETag', etag)
      .header('Cache-Control', 'private, max-age=3600')
      .header(
        'Content-Disposition',
        download
          ? attachment(`${slugify(row.title, 'produto', 60)}_imagem_${row.slot}.${EXTENSION[mime]}`)
          : 'inline',
      )
      .header('Content-Security-Policy', "default-src 'none'; sandbox")
      .header('Cross-Origin-Resource-Policy', 'same-origin');
    const sent = request.headers['if-none-match'];
    const candidates = (Array.isArray(sent) ? sent.join(',') : (sent ?? ''))
      .split(',')
      .map((c) => c.trim().replace(/^W\//, ''));
    if (candidates.includes(etag) || candidates.includes('*')) return reply.code(304).send();

    let object;
    try {
      object = await media.get(key);
    } catch (error) {
      if (isMediaStoreError(error)) throw unreadable();
      throw error;
    }
    if (object === null) {
      throw new NotFoundError(
        'library.asset_no_media',
        'O arquivo desta imagem não foi encontrado no armazenamento.',
      );
    }
    // Um objeto de outro tamanho que o do banco não é a imagem gravada: não se serve.
    if (object.totalBytes !== total || object.bytes.byteLength !== total) throw unreadable();
    void reply.header('Content-Length', String(total));
    if (request.method === 'HEAD') return reply.send(Readable.from([]));
    return reply.send(Buffer.from(object.bytes));
  });
}

/** O armazenamento não entregou a imagem como o banco a guardou: 502, e a causa só vai para o log (INV-004). */
const unreadable = (): ExternalServiceError =>
  new ExternalServiceError('r2', 'o armazenamento não devolveu a imagem como o banco a guardou', {
    code: 'library.asset_unreadable',
    retryable: true,
  });
