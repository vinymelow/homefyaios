/**
 * Os anexos do dono (`/api/attachments*`; ADR-067; INV-001, INV-004). Cookie, CSRF (`X-Jarvis`) e tudo o mais que a API exige.
 *
 *  - `POST /api/attachments[?callId=]`   o corpo é o ARQUIVO, cru (`Content-Type` de imagem ou vídeo da lista fechada). Sem multipart: nenhum
 *                                        analisador de formulário na superfície. O tipo é o da assinatura dos bytes; o declarado só é conferido.
 *                                        Mesmo conteúdo duas vezes = o mesmo anexo (200, `duplicate: true`), sem novo evento;
 *  - `GET /api/attachments`              os mais recentes (só metadados) e os limites, para a tela conferir antes de enviar;
 *  - `GET /api/attachments/:id/content`  o arquivo de volta, só para a sessão do dono: tipo FIXO da assinatura guardada, `nosniff`, `sandbox`,
 *                                        sem nome, cache privado. Nada é executado nem interpretado (INV-004).
 * A API NÃO escreve no R2 (INV-001): o arquivo vai para o Postgres, só-acréscimo.
 */
import {
  ATTACHMENT_MIMES,
  AttachmentListResponse,
  AttachmentUploadResponse,
} from '@homefy/contracts';
import { NotFoundError } from '@homefy/core';
import { withTransaction, type Pool } from '@homefy/db';
import type { FastifyInstance } from 'fastify';
import type { AttachmentsConfig } from '../../config';
import {
  attachmentLimits,
  listAttachments,
  readAttachment,
  storeAttachment,
} from '../../channels/attachments';
import { parseByteRange } from '../../lib/byte-range';
import { problemFor, sendProblem } from '../problem';

export interface AttachmentRouteDeps {
  pool: Pool;
  limits: AttachmentsConfig;
}

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

/** Folga sobre o maior arquivo: o corpo é o arquivo e nada mais. */
const BODY_SLACK_BYTES = 4096;

export function registerAttachmentRoutes(api: FastifyInstance, deps: AttachmentRouteDeps): void {
  // Escopo próprio: os tipos de arquivo só têm analisador AQUI. O resto da API continua falando só JSON.
  void api.register(async (scope) => {
    const bodyLimit =
      Math.max(deps.limits.maxImageBytes, deps.limits.maxVideoBytes) + BODY_SLACK_BYTES;
    scope.addContentTypeParser(
      [...ATTACHMENT_MIMES, 'image/jpg', 'application/octet-stream'],
      { parseAs: 'buffer', bodyLimit },
      (_request, body, done) => done(null, body),
    );

    scope.post('/attachments', { bodyLimit }, async (request, reply) => {
      const query = request.query as { callId?: unknown };
      let callId: string | null = null;
      if (query.callId !== undefined) {
        if (typeof query.callId !== 'string' || !UUID.test(query.callId)) {
          throw new NotFoundError('voice.call_not_found', 'Essa conversa por voz não existe.');
        }
        callId = query.callId;
      }
      const data = request.body;
      if (!Buffer.isBuffer(data) || data.length === 0) {
        return sendProblem(
          request,
          reply,
          problemFor(415, 'attachment.unsupported_type', 'Formato não aceito', {
            detail:
              'Esse formato não é aceito. Envie imagem PNG, JPEG, WebP ou GIF, ou vídeo MP4, MOV ou WebM.',
          }),
        );
      }
      const result = await withTransaction(deps.pool, (tx) =>
        storeAttachment(tx, {
          data,
          contentType: request.headers['content-type'],
          callId,
          limits: deps.limits,
        }),
      );
      if (!result.ok) {
        return sendProblem(
          request,
          reply,
          problemFor(result.status, result.code, result.title, { detail: result.message }),
        );
      }
      request.log.info(
        {
          attachmentId: result.attachment.id,
          kind: result.attachment.kind,
          bytes: result.attachment.bytes,
          duplicate: result.duplicate,
        },
        'anexo do dono recebido',
      );
      void reply.code(result.duplicate ? 200 : 201);
      return AttachmentUploadResponse.parse({
        attachment: result.attachment,
        duplicate: result.duplicate,
      });
    });

    scope.get('/attachments', async () =>
      AttachmentListResponse.parse({
        items: await listAttachments(deps.pool),
        limits: await attachmentLimits(deps.pool, deps.limits),
      }),
    );

    scope.get('/attachments/:id/content', async (request, reply) => {
      const { id } = request.params as { id: string };
      const found = UUID.test(id) ? await readAttachment(deps.pool, id) : null;
      if (found === null) {
        throw new NotFoundError('attachment.not_found', 'Esse anexo não existe.');
      }
      const etag = `"${found.sha256}"`;
      void reply
        .header('Content-Type', found.mime)
        .header('X-Content-Type-Options', 'nosniff')
        .header('Content-Disposition', 'inline')
        .header('Content-Security-Policy', 'sandbox')
        .header('Cross-Origin-Resource-Policy', 'same-origin')
        .header('Accept-Ranges', 'bytes')
        .header('ETag', etag)
        .header('Cache-Control', 'private, max-age=31536000, immutable');
      if (request.headers['if-none-match'] === etag) return reply.code(304).send();
      const rangeHeader = request.headers['range'];
      const range = parseByteRange(
        typeof rangeHeader === 'string' ? rangeHeader : undefined,
        found.bytes,
      );
      if (range.kind === 'unsatisfiable') {
        void reply.header('Content-Range', `bytes */${found.bytes}`);
        return sendProblem(
          request,
          reply,
          problemFor(416, 'attachment.range_not_satisfiable', 'Trecho fora do arquivo', {
            detail: 'O trecho pedido não existe neste arquivo.',
          }),
        );
      }
      if (range.kind === 'partial') {
        void reply
          .code(206)
          .header('Content-Range', `bytes ${range.start}-${range.end}/${found.bytes}`);
        return reply.send(found.data.subarray(range.start, range.end + 1));
      }
      return reply.send(found.data);
    });
  });
}
