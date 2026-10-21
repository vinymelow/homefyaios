/**
 * O provedor de imagem FALSO (M5b; INV-013): em processo, sem rede, sem chave. Devolve um PNG válido do tamanho pedido e cobra o preço do
 * arquivo de configuração. Sabe falhar de propósito, para os testes provarem o que o X5 faz com o defeito (tipo errado, tamanho errado, provedor
 * fora do ar). Só existe com `CONNECTORS_MODE=fake`; o X5 o escolhe pelo `ImageProviderCatalog`.
 */
import { solidPng } from './png';
import { ImageProviderError, type ImageJob, type ImageProvider, type ImageResult } from './types';

export type FakeImageDefect =
  'wrong_size' | 'not_image' | 'svg' | 'unavailable' | 'refused' | 'too_big';

export interface FakeImageOptions {
  priceUsdMicros: number;
  /** Defeitos programados para as próximas chamadas, na ordem (`null` = sem defeito). */
  defects?: (FakeImageDefect | null)[];
}

export class FakeImageProvider implements ImageProvider {
  readonly id = 'fake' as const;
  readonly mode = 'fake' as const;
  /** As chamadas que chegaram, na ordem: a verdade independente do que o X5 diz ter feito. */
  readonly calls: ImageJob[] = [];
  readonly #price: number;
  readonly #defects: (FakeImageDefect | null)[];

  constructor(options: FakeImageOptions) {
    this.#price = options.priceUsdMicros;
    this.#defects = [...(options.defects ?? [])];
  }

  /** Programa o defeito das próximas chamadas. */
  queueDefects(...defects: (FakeImageDefect | null)[]): void {
    this.#defects.push(...defects);
  }

  async generate(job: ImageJob): Promise<ImageResult> {
    this.calls.push(job);
    const defect = this.#defects.shift() ?? null;
    if (defect === 'unavailable')
      throw new ImageProviderError('unavailable', 'o provedor falso está fora do ar', true);
    if (defect === 'refused')
      throw new ImageProviderError('refused', 'o provedor falso recusou o pedido');
    if (defect === 'not_image') {
      return {
        bytes: new TextEncoder().encode('<html>não sou uma imagem</html>'),
        claimedType: 'image/png',
        costUsdMicros: this.#price,
        meta: { defect },
      };
    }
    if (defect === 'svg') {
      return {
        bytes: new TextEncoder().encode(
          '<svg xmlns="http://www.w3.org/2000/svg"><script>alert(1)</script></svg>',
        ),
        claimedType: 'image/svg+xml',
        costUsdMicros: this.#price,
        meta: { defect },
      };
    }
    const wrong = defect === 'wrong_size';
    const width = wrong
      ? Math.max(1, Math.floor(job.width / 2))
      : defect === 'too_big'
        ? 2_000
        : job.width;
    const height = wrong
      ? Math.max(1, Math.floor(job.height / 2))
      : defect === 'too_big'
        ? 2_000
        : job.height;
    // Uma cor por referência de cliente: dois ativos diferentes nunca têm o mesmo hash.
    const seed = [...job.clientRef].reduce((n, c) => (n * 31 + c.charCodeAt(0)) >>> 0, 7);
    const rgb: [number, number, number] = [seed & 0xff, (seed >> 8) & 0xff, (seed >> 16) & 0xff];
    return {
      bytes: solidPng(width, height, rgb),
      claimedType: 'image/png',
      costUsdMicros: this.#price,
      meta: { simulated: true, kind: job.kind, ...(defect ? { defect } : {}) },
    };
  }
}
