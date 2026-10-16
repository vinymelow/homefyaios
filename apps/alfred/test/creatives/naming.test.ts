/**
 * O nome de cada vídeo: `{produto}_{conceito}_{gancho}_v{n}` (A6 `naming`, Especificação §5.5). É o que o dono lê na matriz e o que o
 * anúncio leva ao Meta no M6: só minúsculas, números e hífen, e o final do id do produto mantém únicos dois produtos de título parecido.
 */
import { describe, expect, it } from 'vitest';
import { CREATIVE_NAME, creativeName, productSlug } from '../../src/creatives/naming';

const A = '0197a5c0-0000-7000-8000-00000000a1b2';
const B = '0197a5c0-0000-7000-8000-00000000c3d4';

describe('productSlug', () => {
  it.each([
    ['Fridge Storage Rack', 'fridge-storage-rack'],
    ['Organizador de Geladeira — Edição Nº 2!', 'organizador-de-geladeira'],
    ['  --Escorredor  de   silicone--  ', 'escorredor-de-silicone'],
    ['日本語のタイトル', 'produto'],
    ['', 'produto'],
    ['A'.repeat(80), 'a'.repeat(24)],
  ])('%j → %j', (title, slug) => {
    expect(productSlug(title)).toBe(slug);
  });

  it('nunca termina nem começa com hífen, mesmo cortando no meio de uma palavra', () => {
    const slug = productSlug('aaaaaaaaaaaaaaaaaaaaaaa bbbbbb');
    expect(slug).not.toMatch(/^-|-$/);
    expect(slug.length).toBeLessThanOrEqual(24);
  });
});

describe('creativeName', () => {
  const base = { productTitle: 'Fridge Storage Rack', conceptId: 'c1', hookId: 'h2', variant: 1 };

  it('segue o padrão, com o final do id do produto', () => {
    const name = creativeName({ ...base, productId: A });
    expect(name).toBe('fridge-storage-rack-0000a1b2_c1_h2_v1');
    expect(name).toMatch(CREATIVE_NAME);
  });

  it('dois produtos de título igual não dão o mesmo nome; a tomada de outro provedor é v2', () => {
    expect(creativeName({ ...base, productId: A })).not.toBe(
      creativeName({ ...base, productId: B }),
    );
    expect(creativeName({ ...base, productId: A, variant: 2 })).toMatch(/_v2$/);
  });

  it('recusa conceito, gancho ou tomada fora do padrão em vez de gravar um nome que a checagem reprovaria', () => {
    expect(() => creativeName({ ...base, productId: A, conceptId: 'conceito1' })).toThrow(
      RangeError,
    );
    expect(() => creativeName({ ...base, productId: A, hookId: 'h10' })).toThrow(RangeError);
    expect(() => creativeName({ ...base, productId: A, variant: 0 })).toThrow(RangeError);
  });

  it('o padrão recusa maiúscula, espaço e o que não é nome de vídeo', () => {
    for (const bad of [
      'Rack_c1_h1_v1',
      'rack c1_h1_v1',
      'rack_c0_h1_v1',
      'rack_c1_h1',
      'rack_c1_h1_v1.mp4',
    ]) {
      expect(CREATIVE_NAME.test(bad), bad).toBe(false);
    }
  });
});
