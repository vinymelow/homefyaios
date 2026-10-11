/**
 * `textRuns`: o texto da página, lugar por lugar, para o Auditor citar onde está cada frase.
 */
import { describe, expect, it } from 'vitest';
import { assemblePage, textRuns } from '../src';

const PAGE = assemblePage({
  headline: 'Folds flat',
  subheadline: 'Collapses to 2 inches.',
  proof: { src: 'https://cdn.shopify.com/a.jpg', alt: 'On a shelf', caption: 'Shown on a shelf' },
  benefits: [
    { lead: 'Saves space', text: 'folds to 2 in' },
    { text: 'Heat safe' },
    { text: 'Easy clean' },
  ],
  specs: [{ label: 'Size', value: '12 in' }],
  shippingLine: 'Ships from the US.',
  returnsLine: '30-day returns.',
  faq: [
    { q: 'Q1?', a: 'A1.' },
    { q: 'Q2?', a: 'A2.' },
    { q: 'Q3?', a: 'A3.' },
  ],
});

describe('textRuns', () => {
  const runs = textRuns(PAGE);
  const at = (location: string) => runs.find((r) => r.location === location)?.text;

  it('cada bloco de texto vem com o lugar onde está, na ordem da página', () => {
    expect(at('promise/h2[0]')).toBe('Folds flat');
    expect(at('promise/p[0]')).toBe('Collapses to 2 inches.');
    expect(at('proof/img[0]@alt')).toBe('On a shelf');
    expect(at('proof/p[0]')).toBe('Shown on a shelf');
    expect(at('benefits/li[0]')).toBe('Saves space — folds to 2 in'); // o <strong> não quebra a frase
    expect(at('benefits/li[2]')).toBe('Easy clean');
    expect(at('specs/th[0]')).toBe('Size');
    expect(at('specs/td[0]')).toBe('12 in');
    expect(at('ship/p[1]')).toBe('30-day returns.');
    expect(at('faq/summary[1]')).toBe('Q2?');
    expect(at('faq/p[2]')).toBe('A3.');
    expect(runs[0]?.location).toBe('promise/h2[0]');
  });

  it('espaços colapsam, bloco vazio e alt vazio não geram linha, e texto fora de seção fica em "page"', () => {
    const odd = textRuns(
      '<div class="hf-promise"><h2>  A \n  B  </h2><p></p></div><div class="outro"><p>solto</p><img src="https://cdn.shopify.com/a.jpg" alt=" "></div><span>fora</span>',
    );
    expect(odd).toEqual([
      { location: 'promise/h2[0]', text: 'A B' },
      { location: 'page/p[0]', text: 'solto' },
    ]);
    expect(textRuns('')).toEqual([]);
    expect(
      textRuns('<div class="hf-faq"><details><summary>Q</summary><p>A</p></details></div>'),
    ).toEqual([
      { location: 'faq/summary[0]', text: 'Q' },
      { location: 'faq/p[0]', text: 'A' },
    ]);
  });

  it('imagem sem atributo alt não gera linha', () => {
    expect(
      textRuns('<div class="hf-proof"><img src="https://cdn.shopify.com/a.jpg"></div>'),
    ).toEqual([]);
  });
});
