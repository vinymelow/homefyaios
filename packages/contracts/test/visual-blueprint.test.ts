/** O roteiro visual (M5b, T-531; ADR-046): contrato do item, do roteiro e do `CopyDoc` que o carrega. */
import { describe, expect, it } from 'vitest';
import { CopyDoc, VisualBlueprint, VisualItem, splitBlueprint } from '../src/agents';

const F = '0197a5c0-0000-7000-8000-0000000000f1';
const base = {
  slot: 'v1',
  kind: 'image',
  section: 'visual_proof',
  purpose: 'Mostra o produto em uso.',
  width: 1200,
  height: 1200,
  alt: 'Rack on a fridge shelf',
  variant: null,
  fact_ids: [F],
  reference: { url: 'https://supplier.example/img/rack-1.jpg', role: 'in_scale' },
  text_on_image: null,
};

describe('VisualItem e VisualBlueprint', () => {
  it('um item completo passa; sem fato não passa (INV-020); sem referência passa (vira pedido ao dono)', () => {
    expect(VisualItem.parse(base).slot).toBe('v1');
    expect(VisualItem.safeParse({ ...base, fact_ids: [] }).success).toBe(false);
    expect(VisualItem.parse({ ...base, reference: null }).reference).toBeNull();
  });

  it('recusa tamanho fora da faixa, alt longo demais, tipo desconhecido e campo a mais', () => {
    expect(VisualItem.safeParse({ ...base, width: 100 }).success).toBe(false);
    expect(VisualItem.safeParse({ ...base, alt: 'a'.repeat(126) }).success).toBe(false);
    expect(VisualItem.safeParse({ ...base, kind: 'video' }).success).toBe(false);
    expect(VisualItem.safeParse({ ...base, extra: 1 }).success).toBe(false);
  });

  it('o roteiro tem no máximo 8 itens, sem slot repetido; só o infográfico leva texto na imagem, e ele é obrigatório', () => {
    const many = Array.from({ length: 9 }, (_, i) => ({ ...base, slot: `v${i + 1}` }));
    expect(VisualBlueprint.safeParse(many).success).toBe(false);
    expect(VisualBlueprint.safeParse([base, base]).success).toBe(false);
    expect(VisualBlueprint.safeParse([{ ...base, text_on_image: '12 in' }]).success).toBe(false);
    expect(VisualBlueprint.safeParse([{ ...base, kind: 'infographic' }]).success).toBe(false);
    expect(
      VisualBlueprint.safeParse([{ ...base, kind: 'infographic', text_on_image: '12 in' }]).success,
    ).toBe(true);
  });

  it('splitBlueprint separa o que se gera do que vira pedido ao dono', () => {
    const items = VisualBlueprint.parse([base, { ...base, slot: 'v2', reference: null }]);
    const { generable, needsReference } = splitBlueprint(items);
    expect(generable.map((i) => i.slot)).toEqual(['v1']);
    expect(needsReference.map((i) => i.slot)).toEqual(['v2']);
  });
});

describe('CopyDoc com o roteiro visual', () => {
  const minimal = {
    status: 'THIN_FACTS',
    strategy: {
      awareness: 'problem_aware',
      angle: 'a',
      backup_angle: 'b',
      offer: { offer_id: null, bundle: null, guarantee: null },
      season_frame: null,
      rationale: 'r',
      evidence_refs: [],
    },
    page: {
      headline: '',
      subheadline: '',
      benefits: [],
      how_it_works: [],
      use_cases: [],
      objections: [],
      faq: [],
      shipping_line: '',
      guarantee_line: null,
      cta: '',
    },
    ad_blocks: {
      headlines_by_awareness: { problem_aware: [], solution_aware: [], product_aware: [] },
      primary_texts: { short: '', medium: '', long: '' },
    },
    seo: { title_tag: '', meta_description: '' },
    dropped_claims: [],
    facts_needed: ['x'],
  };

  it('uma cópia de antes do M5b (sem o campo) lê como roteiro vazio', () => {
    expect(CopyDoc.parse(minimal).visual_blueprint).toEqual([]);
  });

  it('uma cópia com o roteiro o mantém', () => {
    expect(CopyDoc.parse({ ...minimal, visual_blueprint: [base] }).visual_blueprint).toHaveLength(
      1,
    );
  });
});
