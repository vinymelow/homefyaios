/**
 * O escritor da mídia (M5; ADR-041, ponto 6; INV-001): `put` (e `head` e `get` para conferir o que subiu) com a credencial de ESCRITA
 * do R2 (o token de escrita do executor, IMPLEMENTATION.md §4.3). Este arquivo só é importado pelo `alfred-executor` (barreira de lint dos
 * `writer*`). Não existe `delete`: o arquivo nunca é apagado (INV-006). O corpo sobe com o `sha256` assinado no pedido
 * (`x-amz-content-sha256`), então o armazenamento recusa um corpo que não confere com o hash que o X5 calculou.
 */
import { MediaStoreError, reasonForStatus } from './errors';
import { sha256Hex } from './key';
import { createS3, type S3Options } from './s3';
import type { MediaHead, MediaWriter } from './types';

export type MediaWriterOptions = S3Options;

export function createMediaWriter(options: MediaWriterOptions): MediaWriter {
  const s3 = createS3(options);

  async function put(key: string, bytes: Uint8Array, contentType: string): Promise<MediaHead> {
    if (!/^[a-z0-9]+\/[a-z0-9.+-]+$/i.test(contentType)) {
      throw new MediaStoreError('rejected', 'tipo de conteúdo inválido para o objeto');
    }
    const response = await s3.send(
      'PUT',
      key,
      { 'content-type': contentType, 'x-amz-content-sha256': sha256Hex(bytes) },
      bytes,
    );
    if (!response.ok) {
      await response.body?.cancel();
      throw new MediaStoreError(
        reasonForStatus(response.status),
        `o armazenamento respondeu ${response.status}`,
        { status: response.status },
      );
    }
    await response.body?.cancel();
    return { bytes: bytes.byteLength, contentType, etag: response.headers.get('etag') };
  }

  return { put, head: s3.head, get: s3.get };
}
