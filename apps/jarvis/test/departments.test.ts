/**
 * Os departamentos das Decisões (§13.3, ADR-042): o tipo da ação vai para um departamento, a lista agrupa na ordem do Painel,
 * e os nomes batem com os do Painel Homefy (`docs/painel/pipeline.json`).
 */
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import { DEPARTMENTS, departmentOf, groupByDepartment, OTHER_DEPARTMENT } from '@/lib/departments';

describe('departmentOf', () => {
  it.each([
    ['shopify.publish_page', 'paginas'],
    ['shopify.update_description', 'paginas'],
    ['shopify.revert_page', 'paginas'],
    ['video.generate', 'criativos'],
    ['creatives.approve_round', 'criativos'],
    ['creatives.approve_round', 'criativos'],
    ['research.approve_competitors', 'concorrentes'],
    ['ads.create_campaign', 'anuncios'],
    ['ads.pause', 'performance'],
    ['ads.budget_change', 'performance'],
  ])('%s fica em %s', (actionType, id) => {
    expect(departmentOf(actionType).id).toBe(id);
  });

  it('um tipo que a tabela não conhece cai em "Outras decisões": o cartão nunca some', () => {
    expect(departmentOf('klaviyo.activate_flow')).toBe(OTHER_DEPARTMENT);
    expect(departmentOf('')).toBe(OTHER_DEPARTMENT);
  });

  it('o prefixo só vale com o ponto: "shopifyx.algo" não é da família shopify', () => {
    expect(departmentOf('shopifyx.algo')).toBe(OTHER_DEPARTMENT);
  });
});

describe('groupByDepartment', () => {
  const card = (type: string, label: string) => ({ type, label });
  const typeOf = (c: { type: string }) => c.type;

  it('agrupa na ordem do Painel (não na ordem de chegada) e põe "Outras" por último', () => {
    const groups = groupByDepartment(
      [
        card('xyz.coisa', 'outra'),
        card('video.generate', 'v1'),
        card('shopify.publish_page', 'p1'),
        card('ads.pause', 'a1'),
      ],
      typeOf,
    );
    expect(groups.map((g) => g.department.id)).toEqual([
      'paginas',
      'criativos',
      'performance',
      'outras',
    ]);
  });

  it('só traz os departamentos que têm cartão', () => {
    const groups = groupByDepartment([card('video.generate', 'v1')], typeOf);
    expect(groups).toHaveLength(1);
    expect(groupByDepartment([], typeOf)).toEqual([]);
  });

  it('dentro do grupo vale a ordem em que os cartões chegaram (o prazo que vence primeiro, do servidor)', () => {
    const [group] = groupByDepartment(
      [
        card('shopify.publish_page', 'a'),
        card('video.generate', 'x'),
        card('shopify.update_description', 'b'),
        card('shopify.publish_page', 'c'),
      ],
      typeOf,
    );
    expect(group?.items.map((c) => c.label)).toEqual(['a', 'b', 'c']);
  });
});

describe('paridade com o Painel Homefy (docs/painel/pipeline.json, ADR-042)', () => {
  const painel = JSON.parse(
    readFileSync(
      join(import.meta.dirname, '..', '..', '..', 'docs', 'painel', 'pipeline.json'),
      'utf8',
    ),
  ) as { departments: { id: string; name: string; short: string }[] };

  it('os nove departamentos têm o mesmo id, nome e frase, na mesma ordem', () => {
    expect(DEPARTMENTS.map(({ id, name, short }) => ({ id, name, short }))).toEqual(
      painel.departments.map(({ id, name, short }) => ({ id, name, short })),
    );
  });

  it('todo departamento tem ícone', () => {
    for (const department of [...DEPARTMENTS, OTHER_DEPARTMENT]) {
      expect(department.icon).toBeTruthy();
    }
  });
});
