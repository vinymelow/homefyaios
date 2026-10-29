/**
 * Os sete departamentos do System Control (M12; ADR-054 ponto 2): a lista é uma só para a API, o Jarvis e a voz; TODO tipo de ação dos
 * contratos de proposta cai em exatamente um departamento; o `DepartmentView` é estrito e "sem dados" é `null`, nunca zero.
 */
import { describe, expect, it } from 'vitest';
import {
  DEPARTMENT_IDS,
  DEPARTMENT_LABEL,
  DepartmentView,
  DepartmentsResponse,
  departmentOf,
  departmentOfCard,
  isDepartmentId,
} from '../src/api/departments';
import { PROPOSAL_ACTION_TYPES } from '../src/proposals';

describe('DEPARTMENT_IDS', () => {
  it('são os sete que o dono nomeou (G-189), nesta ordem, cada um com nome e frase em português', () => {
    expect(DEPARTMENT_IDS).toEqual([
      'research',
      'generate_1',
      'page_builder',
      'generate_2',
      'ads_test',
      'ads_scale',
      'retention',
    ]);
    for (const id of DEPARTMENT_IDS) {
      expect(DEPARTMENT_LABEL[id].name.length).toBeGreaterThan(0);
      expect(DEPARTMENT_LABEL[id].short.length).toBeGreaterThan(0);
      expect(isDepartmentId(id)).toBe(true);
    }
    expect(isDepartmentId('paginas')).toBe(false);
  });
});

describe('departmentOf', () => {
  it('todo tipo de ação dos contratos de proposta cai em exatamente um departamento', () => {
    for (const action of PROPOSAL_ACTION_TYPES) {
      const id = departmentOf(action);
      expect(id, action).not.toBeNull();
      expect(
        DEPARTMENT_IDS.filter((d) => d === id),
        action,
      ).toHaveLength(1);
    }
  });

  it.each([
    ['research.approve_competitors', 'research'],
    ['product.resolve_outcome', 'research'],
    ['page.approve_assets', 'generate_1'],
    ['image.generate', 'generate_1'],
    ['shopify.publish_page', 'page_builder'],
    ['shopify.update_description', 'page_builder'],
    ['shopify.revert_page', 'page_builder'],
    ['video.generate', 'generate_2'],
    ['creatives.approve_round', 'generate_2'],
    ['ads.create_paused', 'ads_test'],
    ['ads.activate', 'ads_test'],
    ['ads.pause', 'ads_scale'],
    ['ads.budget_change', 'ads_scale'],
    ['klaviyo.activate_flow', 'retention'],
  ])('%s → %s', (action, id) => {
    expect(departmentOf(action)).toBe(id);
  });

  it('o que o mapa não conhece é `null` (o Jarvis mostra em "Outras"); o prefixo só vale com o ponto', () => {
    expect(departmentOf('payments.refund')).toBeNull();
    expect(departmentOf('shopifyx.algo')).toBeNull();
    expect(departmentOf('')).toBeNull();
  });

  it('o cartão de um resultado terminal prefere o departamento gravado no resumo (THIN_FACTS é do Generate 1)', () => {
    expect(
      departmentOfCard({
        actionType: 'product.resolve_outcome',
        summary: { kind: 'outcome', department: 'generate_1' },
      }),
    ).toBe('generate_1');
    expect(
      departmentOfCard({ actionType: 'product.resolve_outcome', summary: { kind: 'generic' } }),
    ).toBe('research');
    expect(
      departmentOfCard({
        actionType: 'shopify.publish_page',
        summary: { kind: 'outcome', department: 'nope' },
      }),
    ).toBe('page_builder');
  });
});

describe('DepartmentView', () => {
  const view = {
    id: 'ads_test',
    name: 'Ads teste',
    short: 'x',
    numbers: [
      {
        key: 'spend',
        label: 'Gasto',
        value: 'US$ 12,00',
        compare: { label: 'vs. 7 dias antes', delta: '+US$ 2,00' },
      },
      { key: 'cpa', label: 'CPA', value: null },
    ],
    cards: [],
    updatedAt: '2026-10-29T12:00:00.000Z',
  };

  it('aceita números formatados, "sem dados" como null e a comparação opcional', () => {
    expect(DepartmentView.parse(view).numbers[1]?.value).toBeNull();
  });

  it('é estrito: id fora dos sete, número vazio ou campo extra são recusados', () => {
    expect(() => DepartmentView.parse({ ...view, id: 'paginas' })).toThrow();
    expect(() =>
      DepartmentView.parse({ ...view, numbers: [{ key: 'x', label: 'y', value: '' }] }),
    ).toThrow();
    expect(() => DepartmentView.parse({ ...view, extra: 1 })).toThrow();
  });

  it('a resposta traz SEMPRE os sete departamentos', () => {
    const generatedAt = view.updatedAt;
    expect(() => DepartmentsResponse.parse({ generatedAt, departments: [view] })).toThrow();
    const all = DEPARTMENT_IDS.map((id) => ({ ...view, id }));
    expect(DepartmentsResponse.parse({ generatedAt, departments: all }).departments).toHaveLength(
      7,
    );
  });
});
