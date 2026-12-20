/** O modo da casca (M12; ADR-054 ponto 1): `voice` por padrão, `classic` por `JARVIS_LAYOUT` ou pelo cookie; a navegação de cada modo. */
import { describe, expect, it } from 'vitest';
import { resolveLayout } from '@/lib/layout';
import { AJUSTES_ITEMS, navGroupsFor, navItemsFor, sectionTitle, tabBarFor } from '@/lib/nav';

describe('resolveLayout', () => {
  it('o padrão é voz; JARVIS_LAYOUT=classic devolve a barra antiga; o cookie deste navegador vence o ambiente', () => {
    expect(resolveLayout(undefined, undefined)).toBe('voice');
    expect(resolveLayout(undefined, 'classic')).toBe('classic');
    expect(resolveLayout('voice', 'classic')).toBe('voice');
    expect(resolveLayout('classic', undefined)).toBe('classic');
    expect(resolveLayout('x', 'y')).toBe('voice');
  });
});

describe('a navegação por modo', () => {
  it('voz: Jarvis, Painel (ADR-069), System Control e Ajustes na barra e nos quatro atalhos do celular', () => {
    const items = navGroupsFor('voice').flatMap((g) => g.items);
    expect(items.map((i) => [i.label, i.href])).toEqual([
      ['Jarvis', '/'],
      ['Painel', '/painel'],
      ['System Control', '/system-control'],
      ['Ajustes', '/ajustes'],
    ]);
    expect(tabBarFor('voice')).toEqual(['jarvis', 'dashboard', 'system_control', 'ajustes']);
  });

  it('o menu Ajustes tem Agentes, Conexões, Configurações, Biblioteca, Pipeline e Decisões (e as outras vistas): nada é apagado', () => {
    expect(AJUSTES_ITEMS.slice(0, 6).map((i) => i.label)).toEqual([
      'Agentes',
      'Conexões',
      'Configurações',
      'Biblioteca',
      'Pipeline',
      'Decisões',
    ]);
    expect(AJUSTES_ITEMS.find((i) => i.id === 'nucleo')?.href).toBe('/nucleo');
    for (const label of ['Descoberta', 'Criativos', 'Anúncios', 'E-mail', 'Social']) {
      expect(AJUSTES_ITEMS.some((i) => i.label === label)).toBe(true);
    }
  });

  it('classic: a barra antiga, inteira, com os quatro atalhos', () => {
    expect(navGroupsFor('classic').map((g) => g.label)).toEqual(['Operação', 'Sistema']);
    expect(navItemsFor('classic').map((i) => i.href)).toEqual([
      '/',
      '/painel',
      '/decisions',
      '/pipeline',
      '/descoberta',
      '/creatives',
      '/anuncios',
      '/email',
      '/social',
      '/biblioteca',
      '/agentes',
      '/conexoes',
      '/settings',
    ]);
    expect(tabBarFor('classic')).toEqual(['nucleo', 'decisions', 'pipeline', 'creatives']);
  });

  it('o caminho da faixa de status nomeia a tela no modo certo', () => {
    expect(sectionTitle('/', 'voice')).toBe('Jarvis');
    expect(sectionTitle('/', 'classic')).toBe('Núcleo');
    expect(sectionTitle('/system-control', 'voice')).toBe('System Control');
    expect(sectionTitle('/painel', 'voice')).toBe('Painel');
    expect(sectionTitle('/nucleo', 'voice')).toBe('Núcleo');
    expect(sectionTitle('/decisions/214', 'voice')).toBe('Decisões');
    expect(sectionTitle('/submit', 'voice')).toBe('Novo produto');
  });
});
