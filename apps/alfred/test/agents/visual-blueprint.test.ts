/**
 * O roteiro visual do A3 (M5b, T-531; ADR-046; HANDOFF §10.4): cada item cita fatos que existem, parte de uma imagem REAL do produto (ou
 * fica sem referência e vira pedido ao dono) e o texto de um infográfico só leva o que os fatos dizem.
 */
import type { VisualItem } from '@homefy/contracts/agents';
import { describe, expect, it } from 'vitest';
import { visualBlueprintProblems, type VisualFactRef } from '../../src/agents/validators';

const F1 = '0197a5c0-0000-7000-8000-0000000000f1';
const F2 = '0197a5c0-0000-7000-8000-0000000000f2';
const facts: VisualFactRef[] = [
  { id: F1, value: '12.6 x 4.3 x 3.1', unit: 'in', class: 'FACT', supersededBy: null },
  { id: F2, value: 'Best seller', unit: null, class: 'CLAIM', supersededBy: null },
];
const REF = 'https://supplier.example/img/rack-1.jpg';
const known = new Set([REF]);

const item = (over: Partial<VisualItem> = {}): VisualItem => ({
  slot: 'v1',
  kind: 'image',
  section: 'visual_proof',
  purpose: 'Mostra o produto em uso.',
  width: 1200,
  height: 1200,
  alt: 'Rack on a fridge shelf',
  variant: null,
  fact_ids: [F1],
  reference: { url: REF, role: 'in_scale' },
  text_on_image: null,
  ...over,
});

describe('visualBlueprintProblems', () => {
  it('um item com fato vigente e imagem real do produto passa', () => {
    expect(visualBlueprintProblems([item()], facts, known)).toEqual([]);
  });

  it('o fato tem de existir e poder sustentar: um id que não é do produto, ou uma CLAIM, é recusado', () => {
    expect(
      visualBlueprintProblems(
        [item({ fact_ids: ['0197a5c0-0000-7000-8000-00000000dead'] })],
        facts,
        known,
      ).join(' '),
    ).toContain('não existe neste produto');
    expect(visualBlueprintProblems([item({ fact_ids: [F2] })], facts, known).join(' ')).toContain(
      'não pode sustentar',
    );
    expect(
      visualBlueprintProblems(
        [item()],
        [{ ...(facts[0] as VisualFactRef), supersededBy: F2 }],
        known,
      ).join(' '),
    ).toContain('não pode sustentar');
  });

  it('a referência tem de ser uma imagem que o produto realmente tem; sem referência é válido (vira pedido ao dono)', () => {
    expect(
      visualBlueprintProblems(
        [item({ reference: { url: 'https://evil.example/x.jpg', role: 'detail' } })],
        facts,
        known,
      ).join(' '),
    ).toContain('não é uma imagem do produto');
    expect(visualBlueprintProblems([item({ reference: null })], facts, known)).toEqual([]);
    // Sem a lista do produto não dá para conferir: o validador não inventa uma.
    expect(
      visualBlueprintProblems(
        [item({ reference: { url: 'https://qualquer.example/a.jpg', role: 'detail' } })],
        facts,
        null,
      ),
    ).toEqual([]);
  });

  it('o texto do infográfico só leva os números dos fatos citados (medida inventada é erro)', () => {
    const ok = item({
      kind: 'infographic',
      section: 'specs',
      text_on_image: '12.6 x 4.3 x 3.1 in',
    });
    expect(visualBlueprintProblems([ok], facts, known)).toEqual([]);
    const invented = item({
      kind: 'infographic',
      section: 'specs',
      text_on_image: '12.6 x 4.3 x 5 in',
    });
    expect(visualBlueprintProblems([invented], facts, known).join(' ')).toContain('número 5');
  });

  it('vírgula decimal e o mesmo número com unidade colada contam como o mesmo número', () => {
    const it2 = item({
      kind: 'infographic',
      section: 'specs',
      text_on_image: '12,6 x 4,3 x 3,1in',
    });
    expect(visualBlueprintProblems([it2], facts, known)).toEqual([]);
  });
});
