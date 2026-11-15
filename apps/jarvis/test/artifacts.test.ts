import { describe, expect, it } from 'vitest';
import { readHtmlContent } from '../lib/artifacts';
import { failureLabel, formatDuration } from '../lib/product-engine';

describe('readHtmlContent (o conteúdo de um artefato HTML)', () => {
  it('extrai o HTML, o tamanho, as seções e o que faltou', () => {
    expect(
      readHtmlContent({
        html: '<p>oi</p>',
        bytes: 9,
        sections: ['promise', 'faq'],
        missing_assets: [{ need: 'Foto', why: 'prova visual' }, { need: 'Medida' }],
      }),
    ).toEqual({
      html: '<p>oi</p>',
      bytes: 9,
      sections: ['promise', 'faq'],
      missingAssets: [
        { need: 'Foto', why: 'prova visual' },
        { need: 'Medida', why: '' },
      ],
      themeGaps: [],
    });
  });

  it('ADR-060 · extrai o que falta no tema (theme_gaps); item sem `missing` é ignorado', () => {
    expect(
      readHtmlContent({
        html: '<p>oi</p>',
        theme_gaps: [
          {
            missing: 'sticky add-to-cart on mobile',
            class_mistake: 7,
            effect: 'O botão some ao rolar.',
          },
          { missing: 'price inside the description', class_mistake: null },
          { effect: 'sem nome' },
          'texto',
        ],
      })?.themeGaps,
    ).toEqual([
      {
        missing: 'sticky add-to-cart on mobile',
        effect: 'O botão some ao rolar.',
        classMistake: 7,
      },
      { missing: 'price inside the description', effect: '', classMistake: null },
    ]);
  });

  it('só o HTML basta; o resto ausente vira vazio, nunca erro de tela', () => {
    expect(readHtmlContent({ html: '' })).toEqual({
      html: '',
      bytes: null,
      sections: [],
      missingAssets: [],
      themeGaps: [],
    });
  });

  it.each([null, undefined, 'texto', 42, [], {}, { html: 3 }])('%j não é uma página', (content) => {
    expect(readHtmlContent(content)).toBeNull();
  });

  it('ignora itens malformados nas listas', () => {
    expect(
      readHtmlContent({
        html: 'x',
        sections: ['faq', 3, null],
        missing_assets: [1, { why: 'x' }, null],
      }),
    ).toMatchObject({ sections: ['faq'], missingAssets: [] });
  });
});

describe('textos do Product Engine', () => {
  it('motivo de falha conhecido tem texto; desconhecido aparece pelo código', () => {
    expect(failureLabel('budget_exceeded')).toBe('Estourou o orçamento');
    expect(failureLabel('denied')).toBe('Negada pela política');
    expect(failureLabel('algo_novo')).toBe('algo_novo');
  });

  it.each([
    [850, '850 ms'],
    [4200, '4 s'],
    [59_400, '59 s'],
    [75_000, '1 min 15 s'],
    [600_000, '10 min 0 s'],
  ])('duração %i ms vira "%s"', (ms, text) => {
    expect(formatDuration(ms)).toBe(text);
  });
});
