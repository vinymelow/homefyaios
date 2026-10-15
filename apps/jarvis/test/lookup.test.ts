import { describe, expect, it } from 'vitest';
import { actorLabel } from '../lib/describe-event';
import { actionLabel, factLabel } from '../lib/decisions';
import { labelOf } from '../lib/lookup';
import { failureLabel } from '../lib/product-engine';
import { failureText } from '../lib/publications';

describe('labelOf (rótulo só de chave própria da tabela)', () => {
  const table = { a: 'Alfa', b: 'Beta' };

  it('chave da tabela: o rótulo; chave que ela não conhece: a própria chave', () => {
    expect(labelOf(table, 'a')).toBe('Alfa');
    expect(labelOf(table, 'z')).toBe('z');
    expect(labelOf(table, '')).toBe('');
  });

  it.each([
    'constructor',
    'toString',
    'valueOf',
    'hasOwnProperty',
    '__proto__',
    'isPrototypeOf',
    '__defineGetter__',
  ])('"%s" (herdado de todo objeto) não é rótulo: volta como texto', (key) => {
    expect(labelOf(table, key)).toBe(key);
  });
});

describe('os textos de fora (códigos de falha, ações, fatos, autores) nunca viram uma função na tela', () => {
  it.each(['constructor', 'toString', '__proto__'])('%s', (key) => {
    expect(failureText(key)).toBe(key);
    expect(failureLabel(key)).toBe(key);
    expect(actionLabel(key)).toBe(key);
    expect(factLabel(key)).toBe(key);
    expect(actorLabel(key)).toBe(key);
  });

  it('e os rótulos de verdade continuam valendo', () => {
    expect(failureText('drift')).toMatch(/editada/);
    expect(actionLabel('shopify.publish_page')).toBe('Publicar a página do produto');
    expect(factLabel('audit.verdict')).toBe('Veredicto do Auditor');
    expect(actorLabel('operator')).toBe('Você');
    expect(actorLabel('executor:X1')).toBe('X1');
  });
});
