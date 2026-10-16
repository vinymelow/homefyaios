/**
 * A mídia em memória (INV-013): o `MediaWriter` dos testes de um processo só (o X5 contra o Postgres de verdade, sem rede) e o leitor
 * deles. Guarda o que recebe e nunca apaga. Faz o papel do R2 também no `Range`, para o proxy da API ser testado sem o `fake-r2`.
 */
import { MediaStoreError } from './errors';
import { assertMediaKey } from './key';
import type { MediaHead, MediaObject, MediaRange, MediaWriter } from './types';

interface Stored {
  bytes: Uint8Array;
  contentType: string;
  etag: string;
}

export class InMemoryMediaStore implements MediaWriter {
  readonly #objects = new Map<string, Stored>();
  #puts = 0;
  /** Os próximos `put` falham com este erro (os testes de falha de infraestrutura). */
  failNextPuts = 0;

  get putCount(): number {
    return this.#puts;
  }

  keys(): string[] {
    return [...this.#objects.keys()];
  }

  /** Os bytes de um objeto, para o teste conferir o conteúdo. */
  bytesOf(key: string): Uint8Array | undefined {
    return this.#objects.get(key)?.bytes;
  }

  // `async` de propósito: uma chave ruim vira promessa REJEITADA, nunca uma exceção síncrona (como o adaptador de rede).
  async put(key: string, bytes: Uint8Array, contentType: string): Promise<MediaHead> {
    assertMediaKey(key);
    if (this.failNextPuts > 0) {
      this.failNextPuts -= 1;
      throw new MediaStoreError(
        'unavailable',
        'o armazenamento falso recusou o envio (falha programada)',
        { status: 503 },
      );
    }
    this.#puts += 1;
    const etag = `"mem-${this.#puts}-${bytes.byteLength}"`;
    this.#objects.set(key, { bytes: Uint8Array.from(bytes), contentType, etag });
    return { bytes: bytes.byteLength, contentType, etag };
  }

  async head(key: string): Promise<MediaHead | null> {
    assertMediaKey(key);
    const found = this.#objects.get(key);
    return found
      ? { bytes: found.bytes.byteLength, contentType: found.contentType, etag: found.etag }
      : null;
  }

  async get(key: string, range?: MediaRange): Promise<MediaObject | null> {
    assertMediaKey(key);
    const found = this.#objects.get(key);
    if (!found) return null;
    const total = found.bytes.byteLength;
    if (range === undefined) {
      return {
        bytes: Uint8Array.from(found.bytes),
        contentType: found.contentType,
        totalBytes: total,
        range: null,
      };
    }
    if (
      !Number.isSafeInteger(range.start) ||
      range.start < 0 ||
      (range.end !== undefined && range.end < range.start)
    ) {
      throw new MediaStoreError('bad_range', 'intervalo inválido');
    }
    if (range.start >= total)
      throw new MediaStoreError('bad_range', 'o intervalo pedido está fora do objeto', {
        status: 416,
      });
    const end = Math.min(range.end ?? total - 1, total - 1);
    return {
      bytes: Uint8Array.from(found.bytes.subarray(range.start, end + 1)),
      contentType: found.contentType,
      totalBytes: total,
      range: { start: range.start, end },
    };
  }
}
