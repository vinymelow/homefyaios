/**
 * A mídia do EXECUTOR (ADR-041, ponto 6; INV-001, INV-013): o escritor do R2, escolhido pelo modo dos conectores.
 *
 *  - `fake` com `R2_ENDPOINT`: o `fake-r2` de rede, a MESMA instância que a API lê (com o par de leitura), então o que o executor
 *    escreve é o que o proxy do vídeo serve;
 *  - `fake` sem endereço: a mídia em memória (testes de um processo só);
 *  - `real`: o R2 de verdade, com o par de chaves de ESCRITA do token do executor (IMPLEMENTATION.md §4.3).
 *
 * Mora ao lado do escritor e leva o nome dele de propósito: a regra de lint `writer*` só deixa o executor importá-lo.
 */
import type { Logger } from '../../lib/logger';
import { FAKE_R2_BUCKET, FAKE_R2_WRITE_ACCESS_KEY, FAKE_R2_WRITE_SECRET_KEY } from './fake/keys';
import { InMemoryMediaStore } from './memory';
import type { MediaWriter } from './types';
import { createMediaWriter } from './writer';

/** O que o executor usa para ESCREVER a mídia. Só existe neste processo (INV-001). Em modo falso não há segredo: as chaves são as da falsa. */
export type MediaWriteConfig =
  | {
      mode: 'fake';
      /** O `fake-r2` de rede (`http://host:porta`); sem ele, a mídia fica em memória. */
      endpoint?: string;
      bucket?: string;
    }
  | {
      mode: 'real';
      /** `https://<conta>.r2.cloudflarestorage.com`. */
      endpoint: string;
      bucket: string;
      /** Contém segredo: nunca registrar. */
      accessKeyWrite: string;
      /** Contém segredo: nunca registrar. */
      secretKeyWrite: string;
    };

export function createExecutorMedia(
  config: MediaWriteConfig,
  options: { logger: Logger; memory?: InMemoryMediaStore },
): MediaWriter {
  if (config.mode === 'fake') {
    if (config.endpoint === undefined) {
      options.logger.info(
        { armazenamento: 'memória' },
        'mídia falsa em memória (só testes de um processo)',
      );
      return options.memory ?? new InMemoryMediaStore();
    }
    return createMediaWriter({
      mode: 'fake',
      endpoint: config.endpoint,
      bucket: config.bucket ?? FAKE_R2_BUCKET,
      accessKeyId: FAKE_R2_WRITE_ACCESS_KEY,
      secretAccessKey: FAKE_R2_WRITE_SECRET_KEY,
    });
  }
  return createMediaWriter({
    mode: 'real',
    endpoint: config.endpoint,
    bucket: config.bucket,
    accessKeyId: config.accessKeyWrite,
    secretAccessKey: config.secretKeyWrite,
  });
}
