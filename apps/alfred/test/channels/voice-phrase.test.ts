/**
 * A frase da confirmação por voz (ADR-040 ponto 4; G-86; INV-026). A conferência é de IGUALDADE depois de normalizar: errar para o
 * lado do "não ouvi" só custa repetir a frase; errar para o outro seria aprovar o que o dono não aprovou. Função pura: sem banco.
 */
import { describe, expect, it } from 'vitest';
import {
  confirmationPhrase,
  matchesPhrase,
  normalizeSpeech,
} from '../../src/channels/voice/phrase';

describe('a frase que o dono diz', () => {
  it('cada decisão tem o seu verbo e o código do cartão', () => {
    expect(confirmationPhrase('approve', 214)).toBe('confirmo 214');
    expect(confirmationPhrase('reject', 7)).toBe('rejeito 7');
    expect(confirmationPhrase('defer', 1203)).toBe('adio 1203');
  });
});

describe('os números por extenso viram dígitos', () => {
  it.each([
    ['duzentos e catorze', '214'],
    ['duzentos e quatorze', '214'],
    ['cento e vinte e um', '121'],
    ['cem', '100'],
    ['mil duzentos e catorze', '1214'],
    ['dois mil e cem', '2100'],
    ['mil', '1000'],
    ['vinte e um', '21'],
    ['quarenta e dois', '42'],
    ['sete', '7'],
    ['zero', '0'],
    ['dezessete', '17'],
    ['dois um quatro', '214'],
    ['2 1 4', '214'],
    ['novecentos e noventa e nove', '999'],
  ])('%s → %s', (spoken, digits) => {
    expect(normalizeSpeech(spoken)).toBe(digits);
  });

  it('acento, caixa e pontuação não importam', () => {
    expect(normalizeSpeech('  Três,  QUATRO!  ')).toBe('34');
    expect(normalizeSpeech('Confirmo, duzentos e catorze.')).toBe('confirmo 214');
  });

  it('dois números separados por palavras seguem separados', () => {
    expect(normalizeSpeech('confirmo 214 e 215')).toBe('confirmo 214 e 215');
    expect(normalizeSpeech('dois e catorze')).toBe('2 e 14');
  });
});

describe('o que casa com "confirmo 214"', () => {
  it.each([
    'confirmo 214',
    'Confirmo 214.',
    'confirmo duzentos e catorze',
    'Sim, confirmo 214',
    'confirmo 214, obrigado',
    'pode confirmo 214 por favor',
    'confirmo o cartão 214',
    'confirmo o cartão duzentos e catorze, por favor',
    'ok confirmo 2 1 4',
  ])('%s', (utterance) => {
    expect(matchesPhrase(utterance, 'confirmo 214')).toBe(true);
  });
});

describe('o que NÃO casa (nunca aprova o que o dono não aprovou)', () => {
  it.each([
    ['a negação', 'não confirmo 214'],
    ['a negação separada', 'não, confirmo 214'],
    ['a negação depois', 'confirmo 214 não'],
    ['outro cartão', 'confirmo 215'],
    ['um número a mais', 'confirmo 214 e 215'],
    ['só um pedaço do número', 'confirmo 21'],
    ['um número maior que contém o código', 'confirmo 2140'],
    ['o verbo de outra decisão', 'rejeito 214'],
    ['sem verbo', '214'],
    ['só o verbo', 'confirmo'],
    ['vazio', ''],
    ['só cortesia', 'sim, por favor'],
    ['o verbo repetido', 'confirmo 214 confirmo 214'],
    ['uma pergunta', 'será que eu confirmo 214'],
    ['uma conversa em volta', 'eu quero ver antes, depois confirmo 214'],
    ['o número em outro lugar', '214 confirmo'],
    ['palavra no meio', 'confirmo talvez 214'],
  ])('%s: %s', (_why, utterance) => {
    expect(matchesPhrase(utterance, 'confirmo 214')).toBe(false);
  });

  it('cada verbo só casa com a sua decisão', () => {
    expect(matchesPhrase('rejeito 7', confirmationPhrase('reject', 7))).toBe(true);
    expect(matchesPhrase('confirmo 7', confirmationPhrase('reject', 7))).toBe(false);
    expect(matchesPhrase('adio sete', confirmationPhrase('defer', 7))).toBe(true);
    expect(matchesPhrase('adio 7', confirmationPhrase('approve', 7))).toBe(false);
  });
});
