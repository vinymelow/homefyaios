/**
 * A chave do objeto de um vídeo (ADR-041, ponto 6): `creatives/<produto>/<criativo>/<sha256>.mp4`; a de um ativo da página (ADR-046, ponto 5):
 * `page-assets/<produto>/<sha256>.<ext>`, com `ext` da lista fechada de tipos de imagem. O hash do conteúdo na chave faz o
 * `put` idempotente (o mesmo conteúdo cai na mesma chave) e impede que um vídeo seja trocado por outro sem deixar rastro. A chave entra
 * num caminho de URL assinado: só este formato é aceito, nada de `..`, barra a mais, percent-encoding ou caractere de controle.
 */
import { createHash } from 'node:crypto';
import type { PageAssetMediaType } from '@homefy/contracts';
import { MediaStoreError } from './errors';

const SEGMENT = '[A-Za-z0-9][A-Za-z0-9_-]{0,63}';
const VIDEO_KEY = new RegExp(`^creatives/${SEGMENT}/${SEGMENT}/[0-9a-f]{64}\\.mp4$`);
const ASSET_KEY = new RegExp(`^page-assets/${SEGMENT}/[0-9a-f]{64}\\.(png|jpg|webp|gif)$`);

/** A extensão de cada tipo de imagem que um ativo aceita (SVG nunca, INV-004). */
const ASSET_EXTENSION: Record<PageAssetMediaType, string> = {
  'image/png': 'png',
  'image/jpeg': 'jpg',
  'image/webp': 'webp',
  'image/gif': 'gif',
};

export function mediaKey(parts: { productId: string; creativeId: string; sha256: string }): string {
  const key = `creatives/${parts.productId}/${parts.creativeId}/${parts.sha256}.mp4`;
  assertMediaKey(key);
  return key;
}

/** A chave de um ativo da página: o hash do conteúdo e a extensão do tipo que o X5 conferiu pelos bytes. */
export function assetKey(parts: {
  productId: string;
  sha256: string;
  mediaType: PageAssetMediaType;
}): string {
  const key = `page-assets/${parts.productId}/${parts.sha256}.${ASSET_EXTENSION[parts.mediaType]}`;
  assertMediaKey(key);
  return key;
}

export const isVideoKey = (key: string): boolean => VIDEO_KEY.test(key);
export const isAssetKey = (key: string): boolean => ASSET_KEY.test(key);

/** Qualquer chave que o armazenamento aceita: de vídeo ou de ativo. O proxy de cada um confere a SUA (`isVideoKey`, `isAssetKey`). */
export function isMediaKey(key: string): boolean {
  return VIDEO_KEY.test(key) || ASSET_KEY.test(key);
}

export function assertMediaKey(key: string): void {
  if (!isMediaKey(key)) {
    // Não repete a chave recebida: pode ser exatamente o que alguém tentou injetar.
    throw new MediaStoreError(
      'bad_key',
      'a chave do objeto não está no formato creatives/<produto>/<criativo>/<sha256>.mp4 nem page-assets/<produto>/<sha256>.<ext>',
    );
  }
}

/**
 * O que o banco guarda em `creatives.media_uri`: `r2:` e a chave do objeto (o nome do bucket não entra). Quem escreve é o X5, quem lê
 * é o proxy do vídeo da API; os dois falam por aqui, e o valor lido do banco só vira chave se for exatamente uma chave válida.
 */
export const MEDIA_URI_PREFIX = 'r2:';

export const mediaUriOf = (key: string): string => `${MEDIA_URI_PREFIX}${key}`;

/** A chave de um `media_uri`, ou `null` se ele não tem o formato (nunca devolve texto que não seja uma chave válida). */
export function keyOfMediaUri(uri: string): string | null {
  if (!uri.startsWith(MEDIA_URI_PREFIX)) return null;
  const key = uri.slice(MEDIA_URI_PREFIX.length);
  return isMediaKey(key) ? key : null;
}

/** A chave de vídeo de um `media_uri`, ou `null`: o proxy do vídeo nunca serve um ativo, nem o contrário. */
export const keyOfVideoUri = (uri: string): string | null => {
  const key = keyOfMediaUri(uri);
  return key !== null && isVideoKey(key) ? key : null;
};

/** A chave de ativo de um `media_uri`, ou `null`. */
export const keyOfAssetUri = (uri: string): string | null => {
  const key = keyOfMediaUri(uri);
  return key !== null && isAssetKey(key) ? key : null;
};

export const sha256Hex = (bytes: Uint8Array): string =>
  createHash('sha256').update(bytes).digest('hex');

/**
 * A chave que o "testar conexão" consulta (T-1118; ADR-053): do formato do Alfred, mas de um produto e um vídeo que não existem. O `HEAD`
 * responde "não existe" com a chave certa e "recusado" com a errada; nada é lido nem gravado.
 */
export const PROBE_MEDIA_KEY = mediaKey({
  productId: '00000000-0000-7000-8000-000000000000',
  creativeId: '00000000-0000-7000-8000-000000000000',
  sha256: '0'.repeat(64),
});
