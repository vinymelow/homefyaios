/**
 * A mídia da API (ADR-041, ponto 6; INV-001, INV-013): o leitor do R2 para o proxy do vídeo, escolhido pelo modo dos conectores, com o
 * par de chaves só de LEITURA (`R2_ACCESS_KEY_READ`, `R2_SECRET_KEY_READ`; G-106). Em modo falso as chaves são as do `fake-r2`, que
 * recusa qualquer escrita com elas.
 */
import { FAKE_R2_BUCKET, FAKE_R2_READ_ACCESS_KEY, FAKE_R2_READ_SECRET_KEY } from './fake/keys';
import { createMediaReader } from './reader';
import type { MediaReader } from './types';

export type MediaReadConfig =
  | {
      mode: 'fake';
      /** O `fake-r2` de rede. */
      endpoint: string;
      bucket?: string;
    }
  | {
      mode: 'real';
      endpoint: string;
      bucket: string;
      /** Contém segredo: nunca registrar. */
      accessKeyRead: string;
      /** Contém segredo: nunca registrar. */
      secretKeyRead: string;
    };

export function createApiMedia(config: MediaReadConfig): MediaReader {
  if (config.mode === 'fake') {
    return createMediaReader({
      mode: 'fake',
      endpoint: config.endpoint,
      bucket: config.bucket ?? FAKE_R2_BUCKET,
      accessKeyId: FAKE_R2_READ_ACCESS_KEY,
      secretAccessKey: FAKE_R2_READ_SECRET_KEY,
    });
  }
  return createMediaReader({
    mode: 'real',
    endpoint: config.endpoint,
    bucket: config.bucket,
    accessKeyId: config.accessKeyRead,
    secretAccessKey: config.secretKeyRead,
  });
}
