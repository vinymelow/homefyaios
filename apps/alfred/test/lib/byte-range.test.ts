/**
 * O `Range` do proxy do vídeo (M5; ADR-041 ponto 6): um trecho de bytes, como o `<video>` do navegador pede. O que o servidor pode
 * ignorar, ele ignora (e manda o arquivo inteiro); o que é bem escrito mas não existe no arquivo é 416.
 */
import { describe, expect, it } from 'vitest';
import { parseByteRange } from '../../src/lib/byte-range';

const TOTAL = 1000;

describe('parseByteRange', () => {
  it.each([
    ['sem cabeçalho', undefined, { kind: 'full' }],
    ['um trecho no meio', 'bytes=100-199', { kind: 'partial', start: 100, end: 199 }],
    ['do começo ao fim, sem o fim', 'bytes=0-', { kind: 'partial', start: 0, end: 999 }],
    ['de um ponto ao fim', 'bytes=900-', { kind: 'partial', start: 900, end: 999 }],
    ['um byte só', 'bytes=0-0', { kind: 'partial', start: 0, end: 0 }],
    ['o último byte', 'bytes=999-999', { kind: 'partial', start: 999, end: 999 }],
    [
      'o fim passa do arquivo: vale o último byte',
      'bytes=500-5000',
      { kind: 'partial', start: 500, end: 999 },
    ],
    ['os últimos 100 bytes', 'bytes=-100', { kind: 'partial', start: 900, end: 999 }],
    [
      'sufixo maior que o arquivo: o arquivo todo',
      'bytes=-5000',
      { kind: 'partial', start: 0, end: 999 },
    ],
    [
      'espaços e maiúsculas na unidade',
      '  Bytes = 10-19 ',
      { kind: 'partial', start: 10, end: 19 },
    ],
  ])('%s', (_label, header, expected) => {
    expect(parseByteRange(header, TOTAL)).toEqual(expected);
  });

  it.each([
    ['começa depois do último byte', 'bytes=1000-'],
    ['começa muito depois', 'bytes=5000-6000'],
    ['sufixo de zero bytes', 'bytes=-0'],
    ['começo que nem cabe num inteiro seguro', 'bytes=99999999999999999999-'],
  ])('416: %s', (_label, header) => {
    expect(parseByteRange(header, TOTAL)).toEqual({ kind: 'unsatisfiable' });
  });

  it.each([
    ['outra unidade', 'items=0-5'],
    ['vários trechos (o servidor pode ignorar)', 'bytes=0-1,5-6'],
    ['fim antes do começo', 'bytes=200-100'],
    ['sem nenhum número', 'bytes=-'],
    ['lixo', 'bytes=abc'],
    ['negativo no meio', 'bytes=1--5'],
    ['sem a unidade', '0-10'],
    ['vazio', ''],
  ])('ignora e manda tudo: %s', (_label, header) => {
    expect(parseByteRange(header, TOTAL)).toEqual({ kind: 'full' });
  });

  it('o fim enorme (maior que um inteiro seguro) vale o último byte', () => {
    expect(parseByteRange('bytes=10-99999999999999999999', TOTAL)).toEqual({
      kind: 'partial',
      start: 10,
      end: 999,
    });
  });

  it('um arquivo vazio não tem trecho que sirva', () => {
    expect(parseByteRange('bytes=0-', 0)).toEqual({ kind: 'unsatisfiable' });
    expect(parseByteRange('bytes=-10', 0)).toEqual({ kind: 'unsatisfiable' });
  });
});
