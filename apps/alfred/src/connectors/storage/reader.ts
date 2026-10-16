/**
 * O leitor da mídia (M5; ADR-041, ponto 6): `head` e `get` com a credencial só de LEITURA (`R2_ACCESS_KEY_READ`, `R2_SECRET_KEY_READ`),
 * o que a API usa no proxy do vídeo. Não existe `put` aqui: o token do R2 deste processo também não tem permissão de escrita, então são
 * duas barreiras (o tipo e a credencial). O navegador nunca vê o endereço do armazenamento nem uma URL assinada.
 */
import { createS3, type S3Options } from './s3';
import type { MediaReader } from './types';

export type MediaReaderOptions = S3Options;

export function createMediaReader(options: MediaReaderOptions): MediaReader {
  const s3 = createS3(options);
  return { head: s3.head, get: s3.get };
}
