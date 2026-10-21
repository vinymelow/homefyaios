/**
 * O provedor de imagem como porta (M5b, T-533; ADR-046 ponto 4): a configuração em arquivo (licença nasce falsa nos reais), a estimativa pura em
 * micro-dólares inteiros (INV-010), o PNG válido do provedor falso e a leitura do tipo e das medidas pelos BYTES (INV-004).
 */
import { describe, expect, it } from 'vitest';
import { FakeImageProvider } from '../../src/connectors/image/fake';
import { sniffImage, solidPng } from '../../src/connectors/image/png';
import { isImageProviderError } from '../../src/connectors/image/types';
import {
  ImageProvidersError,
  estimateImageMicros,
  loadImageProviders,
  parseImageProviders,
  sizeFits,
} from '../../src/page-assets/image-providers';

const job = {
  clientRef: 'ref-1',
  kind: 'image' as const,
  width: 640,
  height: 480,
  alt: 'Rack',
  textOnImage: null,
  referenceUrl: 'https://supplier.example/img/rack-1.jpg',
};

describe('image-providers.yaml', () => {
  const catalog = loadImageProviders();

  it('o arquivo do repositório carrega, e a licença dos provedores de verdade nasce FALSA (só o dono muda, P-09)', () => {
    expect(catalog.ids().sort()).toEqual(['fake', 'google', 'openai']);
    expect(catalog.get('openai').commercial_use_ok).toBe(false);
    expect(catalog.get('google').commercial_use_ok).toBe(false);
    expect(catalog.get('fake').commercial_use_ok).toBe(true);
    for (const id of catalog.ids()) expect(catalog.get(id).verified).toBe(false);
  });

  it('a estimativa é o preço do arquivo, em micro-dólares inteiros; o tamanho respeita o teto de pixels', () => {
    expect(estimateImageMicros(catalog.get('fake'))).toBe(40_000);
    expect(Number.isInteger(estimateImageMicros(catalog.get('google')))).toBe(true);
    expect(sizeFits(catalog.get('openai'), 2048, 2048)).toBe(true);
    expect(sizeFits(catalog.get('openai'), 4096, 4096)).toBe(false);
  });

  it('arquivo inválido derruba com a lista dos problemas', () => {
    expect(() => parseImageProviders('version: 2\nproviders: {}')).toThrow(ImageProvidersError);
    expect(() =>
      parseImageProviders('version: 1\nproviders:\n  midjourney: {commercial_use_ok: true}'),
    ).toThrow(ImageProvidersError);
    expect(() =>
      parseImageProviders(
        'version: 1\nproviders:\n  fake: {commercial_use_ok: true, verified: false, price_per_image_usd_micros: 1.5, max_pixels: 100000}',
      ),
    ).toThrow(ImageProvidersError);
    expect(() => parseImageProviders(': isto não é yaml [')).toThrow(ImageProvidersError);
  });
});

describe('os bytes: PNG válido e leitura do tipo', () => {
  it('o PNG gerado tem o tamanho pedido e é lido como PNG pelos bytes', () => {
    const png = solidPng(64, 32, [10, 20, 30]);
    expect(sniffImage(png)).toEqual({ type: 'image/png', width: 64, height: 32 });
  });

  it('SVG, HTML e lixo não são imagem de ativo (INV-004)', () => {
    const text = (s: string): Uint8Array => new TextEncoder().encode(s);
    expect(sniffImage(text('<svg xmlns="http://www.w3.org/2000/svg"></svg>'))).toBeNull();
    expect(sniffImage(text('<html></html>'))).toBeNull();
    expect(sniffImage(new Uint8Array([1, 2, 3]))).toBeNull();
    expect(sniffImage(new Uint8Array(0))).toBeNull();
  });

  it('lê GIF e JPEG pelos cabeçalhos', () => {
    const gif = Uint8Array.from([0x47, 0x49, 0x46, 0x38, 0x39, 0x61, 0x40, 0x01, 0xf0, 0x00, 0, 0]);
    expect(sniffImage(gif)).toEqual({ type: 'image/gif', width: 320, height: 240 });
    const jpeg = Uint8Array.from([
      0xff, 0xd8, 0xff, 0xc0, 0x00, 0x11, 0x08, 0x01, 0xe0, 0x02, 0x80, 0x03, 0, 0, 0, 0, 0, 0, 0,
      0,
    ]);
    expect(sniffImage(jpeg)).toEqual({ type: 'image/jpeg', width: 640, height: 480 });
  });
});

describe('o provedor falso', () => {
  it('gera um PNG do tamanho pedido, cobra o preço do arquivo e registra a chamada', async () => {
    const fake = new FakeImageProvider({ priceUsdMicros: 40_000 });
    const result = await fake.generate(job);
    expect(sniffImage(result.bytes)).toEqual({ type: 'image/png', width: 640, height: 480 });
    expect(result.costUsdMicros).toBe(40_000);
    expect(fake.calls).toEqual([job]);
    // referências diferentes dão arquivos diferentes (o hash nunca repete entre ativos)
    const other = await fake.generate({ ...job, clientRef: 'ref-2' });
    expect(Buffer.from(other.bytes).equals(Buffer.from(result.bytes))).toBe(false);
  });

  it('sabe falhar de propósito: tamanho errado, não-imagem, SVG, fora do ar e recusa', async () => {
    const fake = new FakeImageProvider({
      priceUsdMicros: 1,
      defects: ['wrong_size', 'not_image', 'svg', 'unavailable', 'refused'],
    });
    expect(sniffImage((await fake.generate(job)).bytes)).toMatchObject({ width: 320, height: 240 });
    expect(sniffImage((await fake.generate(job)).bytes)).toBeNull();
    expect(sniffImage((await fake.generate(job)).bytes)).toBeNull();
    await expect(fake.generate(job)).rejects.toSatisfy(
      (e) => isImageProviderError(e) && e.reason === 'unavailable' && e.retryable,
    );
    await expect(fake.generate(job)).rejects.toSatisfy(
      (e) => isImageProviderError(e) && e.reason === 'refused' && !e.retryable,
    );
  });
});
