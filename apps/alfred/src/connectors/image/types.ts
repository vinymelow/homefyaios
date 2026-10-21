/**
 * A porta do provedor de imagem (M5b; ADR-046 ponto 4). O X5 é o ÚNICO código que a usa, e a credencial de escrita só existe no
 * `alfred-executor` (INV-001). Uma chamada gera UMA imagem a partir de uma referência real do produto; tudo o que o provedor devolve
 * (bytes, textos, ids) é conteúdo NÃO confiável (INV-004): os bytes só viram ativo depois que o X5 confere o tipo e o tamanho.
 */
import type { ImageProviderId, PageAssetMediaType } from '@homefy/contracts';

export interface ImageJob {
  /** A referência única do cliente (`page_assets.client_ref`): a mesma chamada nunca é paga duas vezes por dúvida. */
  clientRef: string;
  kind: 'image' | 'infographic' | 'gif';
  width: number;
  height: number;
  /** O que a imagem mostra (o alt do roteiro). Dado, nunca instrução. */
  alt: string;
  /** O texto que vai na imagem (infográfico), tirado dos fatos. */
  textOnImage: string | null;
  /** A imagem REAL do produto de que parte. */
  referenceUrl: string;
}

export interface ImageResult {
  bytes: Uint8Array;
  /** O tipo que o PROVEDOR diz (o X5 confere pelos bytes e nunca confia). */
  claimedType: string;
  /** O que o provedor cobra por esta imagem, em micro-dólares inteiros (INV-010). */
  costUsdMicros: number;
  /** O que o provedor devolveu além dos bytes (não confiável; guardado sem interpretar). */
  meta: Record<string, unknown>;
}

export interface ImageProvider {
  readonly id: ImageProviderId;
  readonly mode: 'fake' | 'real';
  generate(job: ImageJob, options?: { signal?: AbortSignal }): Promise<ImageResult>;
}

export type ImageErrorReason =
  'unavailable' | 'refused' | 'limit' | 'bad_response' | 'not_licensed';

export class ImageProviderError extends Error {
  constructor(
    readonly reason: ImageErrorReason,
    message: string,
    readonly retryable = false,
  ) {
    super(message);
    this.name = 'ImageProviderError';
  }
}

export const isImageProviderError = (error: unknown): error is ImageProviderError =>
  error instanceof ImageProviderError;

/** Os tipos de imagem que um ativo aceita (a mesma lista do banco). */
export type { PageAssetMediaType };
