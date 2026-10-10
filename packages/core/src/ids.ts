/**
 * UUID v7 (RFC 9562): 48 bits de tempo em ms + 12 bits de contador + 62 bits aleatórios.
 * Ordenável por tempo, o que dá índices B-tree sem fragmentação. Dentro do mesmo milissegundo o contador
 * garante ordem estritamente crescente; se o relógio recuar, o gerador continua do último valor emitido.
 */
/**
 * Aleatoriedade segura da Web Crypto, que existe no Node e em todo navegador. Este pacote é importado pelo Jarvis:
 * nada de `node:crypto`, que o empacotador trocaria por centenas de KB de polyfills.
 */
const webRandom = (size: number): Uint8Array =>
  globalThis.crypto.getRandomValues(new Uint8Array(size));

export interface UuidV7Deps {
  now: () => number;
  random: (size: number) => Uint8Array;
}

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const UUID_V7 = /^[0-9a-f]{8}-[0-9a-f]{4}-7[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i;

/** Cria um gerador com estado próprio (testes injetam relógio e aleatoriedade). */
export function createUuidV7(
  deps: UuidV7Deps = { now: Date.now, random: webRandom },
): () => string {
  let lastMs = -1;
  let counter = 0;

  return () => {
    const nowMs = deps.now();
    if (nowMs > lastMs) {
      lastMs = nowMs;
      // Começa no meio da faixa para sobrar espaço de incremento no mesmo ms (bit alto zerado).
      const seed = deps.random(2);
      counter = new DataView(seed.buffer, seed.byteOffset, seed.byteLength).getUint16(0) & 0x7ff;
    } else {
      counter += 1;
      if (counter > 0xfff) {
        lastMs += 1; // esgotou o contador do ms: empresta o ms seguinte
        counter = 0;
      }
    }

    const bytes = Uint8Array.from(deps.random(16)); // cópia: não altera o buffer devolvido
    // 48 bits de tempo (big-endian)
    let ms = lastMs;
    for (let i = 5; i >= 0; i -= 1) {
      bytes[i] = ms % 256;
      ms = Math.floor(ms / 256);
    }
    bytes[6] = 0x70 | (counter >> 8); // versão 7 + 4 bits altos do contador
    bytes[7] = counter & 0xff;
    bytes[8] = 0x80 | (bytes[8]! & 0x3f); // variante 10 (índice sempre válido: o array tem 16 bytes)

    const hex = Array.from(bytes, (b) => b.toString(16).padStart(2, '0')).join('');
    return `${hex.slice(0, 8)}-${hex.slice(8, 12)}-${hex.slice(12, 16)}-${hex.slice(16, 20)}-${hex.slice(20)}`;
  };
}

/** Gerador padrão do processo. */
export const uuidv7: () => string = createUuidV7();

export const isUuid = (value: string): boolean => UUID.test(value);
export const isUuidV7 = (value: string): boolean => UUID_V7.test(value);

/** Instante embutido num UUID v7. */
export function uuidv7Time(id: string): Date {
  if (!isUuidV7(id)) throw new TypeError(`não é um UUID v7: "${id}"`);
  return new Date(Number.parseInt(id.replace(/-/g, '').slice(0, 12), 16));
}
