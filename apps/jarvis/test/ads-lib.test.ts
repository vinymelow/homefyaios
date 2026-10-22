/**
 * As regras puras da tela Anúncios (M6, T-610): textos em português, dinheiro em centavos inteiros, razões em milésimos ou pontos-base
 * (nunca ponto flutuante para dinheiro, INV-010) e a defasagem do dado.
 */
import { describe, expect, it } from 'vitest';
import {
  ageLabel,
  agreementLabel,
  bpsLabel,
  cpaLabel,
  cpaVersusBreakeven,
  factEntries,
  missingText,
  roasLabel,
} from '@/lib/ads';

describe('a defasagem do dado', () => {
  it('minutos viram palavras curtas', () => {
    expect(ageLabel(null)).toBe('nunca lida');
    expect(ageLabel(0)).toBe('agora há pouco');
    expect(ageLabel(45)).toBe('há 45 min');
    expect(ageLabel(180)).toBe('há 3 h');
    expect(ageLabel(48 * 60)).toBe('há 2 dias');
  });
});

describe('razões inteiras', () => {
  it('ROAS em milésimos e CTR em pontos-base, sempre para baixo', () => {
    expect(roasLabel(3176)).toBe('3,1×');
    expect(roasLabel(2999)).toBe('2,9×');
    expect(roasLabel(null)).toBe('—');
    expect(bpsLabel(116)).toBe('1,1%');
    expect(bpsLabel(0)).toBe('0,0%');
    expect(bpsLabel(null)).toBe('—');
  });

  it('a concordância é inteira e diz quando ninguém respondeu', () => {
    expect(agreementLabel(10_000)).toBe('100%');
    expect(agreementLabel(6_667)).toBe('66%');
    expect(agreementLabel(null)).toBe('sem respostas');
  });

  it('o CPA sem compras não inventa número', () => {
    expect(cpaLabel(null)).toBe('sem compras');
    expect(cpaLabel(942)).toBe('US$ 9,42');
  });
});

describe('o CPA contra o equilíbrio', () => {
  it('abaixo é melhor, acima é prejuízo por compra, e sem dado a tela diz o que falta', () => {
    expect(cpaVersusBreakeven({ cpaCents: 942, purchases: 4 }, 1843)).toEqual({
      kind: 'below',
      text: 'US$ 9,01 abaixo do equilíbrio',
    });
    expect(cpaVersusBreakeven({ cpaCents: 2000, purchases: 2 }, 1843)).toEqual({
      kind: 'above',
      text: 'US$ 1,57 acima do equilíbrio',
    });
    expect(cpaVersusBreakeven({ cpaCents: null, purchases: 0 }, 1843).kind).toBe('unknown');
    expect(cpaVersusBreakeven({ cpaCents: 900, purchases: 1 }, null).text).toBe(
      'Falta definir a margem',
    );
  });
});

describe('os números do registro de sombra', () => {
  it('chaves conhecidas ganham nome e formato; uma chave nova aparece como veio', () => {
    expect(
      factEntries({ spendCents: 2765, purchases: 0, lastFrequencyMilli: 1420, novidade: 7 }),
    ).toEqual([
      { key: 'spendCents', label: 'Gasto', value: 'US$ 27,65' },
      { key: 'purchases', label: 'Compras', value: '0' },
      { key: 'lastFrequencyMilli', label: 'Frequência agora', value: '1,4' },
      { key: 'novidade', label: 'novidade', value: '7' },
    ]);
  });

  it('a frase do que falta lista as chaves', () => {
    expect(missingText([])).toBe('');
    expect(missingText(['ads.economics.taxes_bps', 'product.unit_cost'])).toBe(
      'Falta definir: ads.economics.taxes_bps, product.unit_cost.',
    );
  });
});
