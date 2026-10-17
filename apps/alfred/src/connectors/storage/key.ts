/**
 * A chave do objeto de um vídeo (ADR-041, ponto 6): `creatives/<produto>/<criativo>/<sha256>.mp4`. O hash do conteúdo na chave faz o
 * `put` idempotente (o mesmo conteúdo cai na mesma chave) e impede que um vídeo seja trocado por outro sem deixar rastro. A chave entra
 * num caminho de URL assinado: só este formato é aceito, nada de `..`, barra a mais, percent-encoding ou caractere de controle.
 */
import { createHash } from 'node:crypto';
import { MediaStoreError } from './errors';

const SEGMENT = '[A-Za-z0-9][A-Za-z0-9_-]{0,63}';
const KEY = new RegExp(`^creatives/${SEGMENT}/${SEGMENT}/[0-9a-f]{64}\\.mp4$`);

export function mediaKey(parts: { productId: string; creativeId: string; sha256: string }): string {
  const key = `creatives/${parts.productId}/${parts.creativeId}/${parts.sha256}.mp4`;
  assertMediaKey(key);
  return key;
}

export function isMediaKey(key: string): boolean {
  return KEY.test(key);
}

export function assertMediaKey(key: string): void {
  if (!KEY.test(key)) {
    // Não repete a chave recebida: pode ser exatamente o que alguém tentou injetar.
    throw new MediaStoreError(
      'bad_key',
      'a chave do objeto não está no formato creatives/<produto>/<criativo>/<sha256>.mp4',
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

export const sha256Hex = (bytes: Uint8Array): string =>
  createHash('sha256').update(bytes).digest('hex');
