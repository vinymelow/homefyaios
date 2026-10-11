/**
 * O nome de trabalho de um produto enviado só com o link (`deriveTitle`): legível quando o caminho ajuda, o domínio quando não
 * ajuda. O A1 confirma o produto de verdade; o dono pode dar o nome no envio.
 */
import { describe, expect, it } from 'vitest';
import { deriveTitle } from '../../src/products/submit';

describe('deriveTitle', () => {
  it.each([
    ['https://supplier.example/item/fridge-rack', 'Fridge Rack'],
    ['https://supplier.example/item/Under-Sink_Organizer.html', 'Under Sink Organizer'],
    ['https://supplier.example/p/silicone+lint+brush/', 'Silicone Lint Brush'],
    ['https://supplier.example/item/sleep-mask?color=blue#reviews', 'Sleep Mask'],
    ['https://supplier.example/item/escorredor%20de%20silicone', 'Escorredor De Silicone'],
  ])('%s → %s', (url, expected) => {
    expect(deriveTitle(url)).toBe(expected);
  });

  it.each([
    ['https://www.supplier.example/item/1234567.html', 'Produto de supplier.example'],
    ['https://supplier.example/', 'Produto de supplier.example'],
    ['https://supplier.example/a', 'Produto de supplier.example'],
  ])('sem palavras legíveis no caminho (%s), usa o domínio', (url, expected) => {
    expect(deriveTitle(url)).toBe(expected);
  });

  it('nunca passa de 200 caracteres', () => {
    const long = `https://supplier.example/item/${'palavra-'.repeat(60)}fim`;
    expect(deriveTitle(long).length).toBeLessThanOrEqual(200);
  });
});
