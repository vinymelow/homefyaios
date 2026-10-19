import { describe, expect, it } from 'vitest';
import { PRODUCT_TABS, parseTab, parseVersion } from '../lib/product-tabs';

describe('abas do produto na URL', () => {
  it('cada aba conhecida é entendida; o resto cai na Visão geral', () => {
    for (const tab of PRODUCT_TABS) expect(parseTab(tab.key)).toBe(tab.key);
    expect(parseTab(undefined)).toBe('geral');
    expect(parseTab('anuncios')).toBe('geral');
    expect(parseTab('<script>')).toBe('geral');
  });

  it('as abas Publicações (M3) e Criativos (M5) vêm antes das Execuções e abrem pela URL', () => {
    const keys = PRODUCT_TABS.map((tab) => tab.key);
    expect(keys).toEqual([
      'geral',
      'pagina',
      'fatos',
      'artefatos',
      'publicacoes',
      'criativos',
      'execucoes',
    ]);
    expect(parseTab('publicacoes')).toBe('publicacoes');
    expect(parseTab('criativos')).toBe('criativos');
  });

  it('a versão do HTML pedida precisa ser um UUID', () => {
    const id = '0197a5c0-0000-7000-8000-000000000abc';
    expect(parseVersion(id)).toBe(id);
    expect(parseVersion(id.toUpperCase())).toBe(id.toUpperCase());
    expect(parseVersion(undefined)).toBeNull();
    expect(parseVersion('1; DROP TABLE')).toBeNull();
    expect(parseVersion(`${id}/../x`)).toBeNull();
  });
});
