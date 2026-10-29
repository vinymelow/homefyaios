/**
 * Os departamentos do Jarvis (§13.3, ADR-042; M12: ADR-054 ponto 2): os SETE dos contratos, com ícone e a vista que cada um abre; o tipo da
 * ação vai para um departamento, o cartão de um resultado terminal para o que o resumo gravou, e a lista agrupa na ordem do caminho do produto.
 */
import { DEPARTMENT_IDS, DEPARTMENT_LABEL } from '@homefy/contracts';
import { describe, expect, it } from 'vitest';
import {
  DEPARTMENTS,
  departmentOf,
  departmentOfCardView,
  groupByDepartment,
  OTHER_DEPARTMENT,
} from '@/lib/departments';

describe('DEPARTMENTS', () => {
  it('são os sete dos contratos, na mesma ordem, com o mesmo nome e a mesma frase; cada um tem ícone e uma vista para abrir', () => {
    expect(DEPARTMENTS.map((d) => d.id)).toEqual([...DEPARTMENT_IDS]);
    for (const department of DEPARTMENTS) {
      expect(department.name).toBe(DEPARTMENT_LABEL[department.id].name);
      expect(department.short).toBe(DEPARTMENT_LABEL[department.id].short);
      expect(department.icon).toBeTruthy();
      expect(department.href.startsWith('/')).toBe(true);
      expect(department.view.length).toBeGreaterThan(0);
    }
    expect(OTHER_DEPARTMENT.icon).toBeTruthy();
  });

  it('cada bloco abre a vista de hoje (ADR-054 ponto 1: nada é apagado)', () => {
    const href = Object.fromEntries(DEPARTMENTS.map((d) => [d.id, d.href]));
    expect(href).toEqual({
      research: '/descoberta',
      generate_1: '/biblioteca',
      page_builder: '/pipeline',
      generate_2: '/creatives',
      ads_test: '/anuncios',
      ads_scale: '/anuncios',
      retention: '/email',
    });
  });
});

describe('departmentOf', () => {
  it.each([
    ['shopify.publish_page', 'page_builder'],
    ['shopify.update_description', 'page_builder'],
    ['shopify.revert_page', 'page_builder'],
    ['video.generate', 'generate_2'],
    ['creatives.approve_round', 'generate_2'],
    ['research.approve_competitors', 'research'],
    ['page.approve_assets', 'generate_1'],
    ['ads.create_paused', 'ads_test'],
    ['ads.pause', 'ads_scale'],
    ['ads.budget_change', 'ads_scale'],
  ])('%s fica em %s', (actionType, id) => {
    expect(departmentOf(actionType).id).toBe(id);
  });

  it('um tipo que a tabela não conhece cai em "Outras decisões": o cartão nunca some', () => {
    expect(departmentOf('payments.refund')).toBe(OTHER_DEPARTMENT);
    expect(departmentOf('')).toBe(OTHER_DEPARTMENT);
  });

  it('o prefixo só vale com o ponto: "shopifyx.algo" não é da família shopify', () => {
    expect(departmentOf('shopifyx.algo')).toBe(OTHER_DEPARTMENT);
  });

  it('o cartão de um resultado terminal vai para o departamento que o resumo gravou', () => {
    expect(
      departmentOfCardView({
        actionType: 'product.resolve_outcome',
        summary: { kind: 'outcome', department: 'generate_1' },
      }).id,
    ).toBe('generate_1');
    expect(departmentOfCardView({ actionType: 'product.resolve_outcome' }).id).toBe('research');
  });
});

describe('groupByDepartment', () => {
  const card = (type: string, label: string) => ({ actionType: type, label });
  const self = <T>(c: T) => c;

  it('agrupa na ordem do caminho do produto (não na ordem de chegada) e põe "Outras" por último', () => {
    const groups = groupByDepartment(
      [
        card('xyz.coisa', 'outra'),
        card('video.generate', 'v1'),
        card('shopify.publish_page', 'p1'),
        card('ads.pause', 'a1'),
        card('research.approve_competitors', 'r1'),
      ],
      self,
    );
    expect(groups.map((g) => g.department.id)).toEqual([
      'research',
      'page_builder',
      'generate_2',
      'ads_scale',
      'outras',
    ]);
  });

  it('só traz os departamentos que têm cartão', () => {
    const groups = groupByDepartment([card('video.generate', 'v1')], self);
    expect(groups).toHaveLength(1);
    expect(groupByDepartment([], self)).toEqual([]);
  });

  it('dentro do grupo vale a ordem em que os cartões chegaram (o prazo que vence primeiro, do servidor)', () => {
    const [group] = groupByDepartment(
      [
        card('shopify.publish_page', 'a'),
        card('video.generate', 'x'),
        card('shopify.update_description', 'b'),
        card('shopify.publish_page', 'c'),
      ],
      self,
    );
    expect(group?.items.map((c) => c.label)).toEqual(['a', 'b', 'c']);
  });
});
