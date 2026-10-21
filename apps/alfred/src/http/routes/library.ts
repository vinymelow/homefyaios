/**
 * A biblioteca de ativos na API (M5b, T-530; ADR-046 ponto 7; G-162; IMPLEMENTATION.md §10.9): só LEITURA do que os agentes produziram.
 *
 *   GET /api/library                              a lista (páginas, imagens e vídeos), com as contagens das abas
 *   GET /api/library/pages/:id                    o HTML de uma versão da página, sanitizado (código e preview)
 *   GET /api/library/pages/:id/download           a página como arquivo `.html` (Content-Disposition: attachment)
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
import { attachment, slugify } from '../../lib/filename';

export interface LibraryRouteDeps {
  pool: Pool;
}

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

  api.get('/library', async (request) => {
    const query = LibraryQuery.parse(request.query);
    const product = query.product ?? null;

    const counts = await pool.query<{ pages: number; videos: number }>(
      `SELECT (SELECT count(*)::int FROM artifacts WHERE kind = 'html' AND ($1::uuid IS NULL OR product_id = $1)) AS pages,
              (SELECT count(*)::int FROM creatives
                WHERE media_uri IS NOT NULL AND ($1::uuid IS NULL OR product_id = $1)) AS videos`,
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
    items.sort((a, b) => (a.createdAt < b.createdAt ? 1 : a.createdAt > b.createdAt ? -1 : 0));
    return LibraryListResponse.parse({
      items: items.slice(0, query.limit),
      counts: { page: counts.rows[0]?.pages ?? 0, image: 0, video: counts.rows[0]?.videos ?? 0 },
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
}
