/**
 * Contratos dos criativos (M5; ADR-041): o vocabulário (estados e arestas, checagens, motivos), o brief do A6 com as regras que o
 * contrato impõe sem ler o conteúdo, a proposta `video.generate`, os DTOs da API e os três tetos de IA e vídeo. INV-005, INV-010,
 * INV-011.
 */
import { describe, expect, it } from 'vitest';
import { z } from 'zod';
import {
  CHECK_IDS,
  CREATIVE_ACTORS,
  CREATIVE_SETTLED_STATUSES,
  CREATIVE_STATUSES,
  CREATIVE_TRANSITIONS,
  CreativeDetail,
  CreativeListQuery,
  CreativeReport,
  CreativeReviewRequest,
  CreativesOptionsResponse,
  CreativesRequestBody,
  CreativesSummaryResponse,
  GENERATED_PRODUCTION_MODES,
  LIMIT_DEFINITIONS,
  PRODUCTION_MODES,
  REJECTED_BY,
  VIDEO_LIMIT_KEYS,
  VIDEO_PROVIDER_IDS,
  VISUAL_CHECK_IDS,
  canTransition,
  isLimitKey,
  microsToCentsCeil,
  type CreativeStatus,
} from '../src';
import type { BEAT_KINDS } from '../src/agents';
import {
  CreativeBrief,
  briefProblems,
  creativePairs,
  dimensionsDiffering,
  normalizeDimension,
  parseBeatTime,
  scriptFactIds,
  scriptOf,
  scriptTexts,
} from '../src/agents';
import { PROPOSAL_CONTRACTS, parseProposalParts } from '../src/proposals';

const FACT_A = '0197a5c0-0000-7000-8000-00000000000a';
const FACT_B = '0197a5c0-0000-7000-8000-00000000000b';
const CREATIVE = '0197a5c0-0000-7000-8000-0000000000c1';
const PRODUCT = '0197a5c0-0000-7000-8000-0000000000b1';

// --- O vocabulário ---------------------------------------------------------------------------------------------------

describe('estados e arestas do criativo', () => {
  it('toda aresta liga estados do catálogo, sem duplicata nem laço, e cada uma tem um único executor', () => {
    const seen = new Set<string>();
    for (const t of CREATIVE_TRANSITIONS) {
      expect(CREATIVE_STATUSES, `${t.from} → ${t.to}`).toContain(t.from);
      expect(CREATIVE_STATUSES, `${t.from} → ${t.to}`).toContain(t.to);
      expect(CREATIVE_ACTORS).toContain(t.by);
      expect(t.from).not.toBe(t.to);
      const key = `${t.from}>${t.to}`;
      expect(seen.has(key), `aresta repetida ${key}`).toBe(false);
      seen.add(key);
    }
  });

  it('todo estado é alcançável a partir de `planned`, e os estados em que nada mais acontece não levam a lugar nenhum (exceto o recurso e a mudança de ideia)', () => {
    const reach = new Set<CreativeStatus>(['planned']);
    for (let i = 0; i < CREATIVE_STATUSES.length; i += 1) {
      for (const t of CREATIVE_TRANSITIONS) if (reach.has(t.from)) reach.add(t.to);
    }
    expect([...reach].sort()).toEqual([...CREATIVE_STATUSES].sort());

    for (const status of ['failed', 'denied', 'cancelled'] as const) {
      expect(
        CREATIVE_TRANSITIONS.filter((t) => t.from === status),
        `${status} é um fim`,
      ).toEqual([]);
    }
    // `rejected` só volta pelo recurso (api) e `approved` só vira `rejected` (api): nada sai sozinho do que o dono decidiu.
    expect(CREATIVE_TRANSITIONS.filter((t) => t.from === 'rejected')).toEqual([
      { from: 'rejected', to: 'in_review', by: 'api' },
    ]);
    expect(CREATIVE_TRANSITIONS.filter((t) => t.from === 'approved')).toEqual([
      { from: 'approved', to: 'rejected', by: 'api' },
    ]);
  });

  it('cada papel só faz o que lhe cabe: o X5 gera, o motor julga, o dono revisa', () => {
    expect(canTransition('requested', 'generating', 'executor')).toBe(true);
    expect(canTransition('requested', 'generating', 'scheduler')).toBe(false);
    expect(canTransition('generating', 'generated', 'executor')).toBe(true);
    expect(canTransition('generated', 'checked', 'scheduler')).toBe(true);
    expect(canTransition('generated', 'checked', 'executor')).toBe(false);
    expect(canTransition('in_review', 'approved', 'api')).toBe(true);
    expect(canTransition('in_review', 'approved', 'scheduler')).toBe(false);
    expect(canTransition('checked', 'approved', 'scheduler')).toBe(true); // a aprovação sem amostra
    expect(canTransition('planned', 'generated', 'executor')).toBe(false);
    expect(canTransition('approved', 'in_review', 'api')).toBe(false);
  });

  it('os estados "em que nada mais acontece" são exatamente os que não esperam nem a máquina nem o dono', () => {
    expect([...CREATIVE_SETTLED_STATUSES].sort()).toEqual(
      ['approved', 'cancelled', 'denied', 'failed', 'rejected'].sort(),
    );
  });

  it('o X5 só produz vídeo de IA e de produto: o criador real (REAL_UGC) não se gera (G-103)', () => {
    expect(PRODUCTION_MODES).toEqual(['REAL_UGC', 'AI_PRESENTER_DEMO', 'PRODUCT_DEMO']);
    expect(GENERATED_PRODUCTION_MODES).toEqual(['AI_PRESENTER_DEMO', 'PRODUCT_DEMO']);
  });

  it('as checagens visuais são as três que dependem de olhar o vídeo; os provedores e quem rejeita estão fechados', () => {
    expect(CHECK_IDS).toHaveLength(11);
    expect(new Set(CHECK_IDS).size).toBe(CHECK_IDS.length);
    expect([...VISUAL_CHECK_IDS]).toEqual(['CK-PRODUCT', 'CK-TEXT', 'CK-BRANDS']);
    expect(VIDEO_PROVIDER_IDS).toEqual(['kling', 'veo', 'dreamina', 'fake']);
    expect(REJECTED_BY).toEqual(['checks', 'auditor', 'owner']);
  });

  it('a estimativa em centavos arredonda PARA CIMA: o teto nunca fica abaixo do custo (INV-010)', () => {
    expect(microsToCentsCeil(1_260_000)).toBe(126);
    expect(microsToCentsCeil(1_260_001)).toBe(127);
    expect(microsToCentsCeil(1)).toBe(1);
    expect(microsToCentsCeil(0)).toBe(0);
  });
});

// --- Os três tetos ---------------------------------------------------------------------------------------------------------

describe('os tetos de IA e vídeo (G-115)', () => {
  it('as três chaves existem em LIMIT_DEFINITIONS, são inteiras e aceitam zero (zero desliga a geração)', () => {
    expect(VIDEO_LIMIT_KEYS).toEqual([
      'ai.video_max_cents',
      'ai.daily_cap_cents',
      'ai.cost_per_product_cap_micros',
    ]);
    for (const key of VIDEO_LIMIT_KEYS) {
      expect(isLimitKey(key), key).toBe(true);
      expect(LIMIT_DEFINITIONS[key]).toMatchObject({ integer: true, min: 0 });
    }
  });
});

// --- O brief do A6 -----------------------------------------------------------------------------------------------------------

const beat = (
  kind: (typeof BEAT_KINDS)[number],
  time: string,
  extra: Partial<{ spoken: string; on_screen: string; fact_ids: string[] }> = {},
) => ({
  beat: kind,
  time,
  visual: `visual ${kind}`,
  spoken: extra.spoken ?? `fala ${kind}`,
  on_screen: extra.on_screen ?? '',
  product_action: `ação ${kind}`,
  fact_ids: extra.fact_ids ?? [],
});

const hooks = [
  {
    id: 'h1',
    type: 'question',
    visual: 'close da geladeira',
    line: 'Why is your fridge a mess?',
    on_screen: '',
  },
  {
    id: 'h2',
    type: 'bold_statement',
    visual: 'prateleira cheia',
    line: 'This fits any shelf.',
    on_screen: 'Fits any shelf',
  },
  {
    id: 'h3',
    type: 'visual_surprise',
    visual: 'antes e depois',
    line: '',
    on_screen: 'Watch this',
  },
] as const;

function concept(
  id: string,
  dims: Partial<Record<string, string>> = {},
  extra: Record<string, unknown> = {},
) {
  return {
    concept_id: id,
    type: 'new',
    parent_concept_id: null,
    angle: `organization - tests: does a tidy fridge sell? (${id})`,
    format: 'spoken ugc',
    persona: 'busy mom',
    setting: 'kitchen',
    proof_type: 'live demo',
    awareness: 'problem_aware',
    distinct_from: [],
    hooks,
    beats: [
      beat('hook', '0-3s'),
      beat('problem', '3-7s'),
      beat('demo', '7-15s', { fact_ids: [FACT_A] }),
      beat('proof', '15-20s', { fact_ids: [FACT_A, FACT_B] }),
      beat('cta', '20-25s', { spoken: 'Tap to shop' }),
    ],
    cta: 'Shop now',
    offer_id: null,
    production_mode: 'PRODUCT_DEMO',
    ai_disclosure: false,
    seasonal_version: null,
    assets_needed: [],
    video_brief: {
      aspect: '9:16',
      length_s: 25,
      shots: ['close', 'demo'],
      voice: 'warm female',
      captions: true,
    },
    ...dims,
    ...extra,
  };
}

const brief = (concepts: unknown[]) => ({
  sprint_id: 'sprint-2026-10-16-a',
  product: 'Fridge organizer',
  concepts,
  naming: ['{product}_{concept}_{hook}_v{n}'],
  est_cost_usd: 18.9,
});

const c1 = concept('c1');
const c2 = concept('c2', {
  angle: 'time saving - tests: faster mornings',
  format: 'demo without speech',
});
const c3 = concept('c3', { persona: 'student', setting: 'dorm', proof_type: 'on-screen measure' });

describe('CreativeBrief — o que o contrato impõe sem ler o conteúdo', () => {
  it('aceita um brief com conceitos distintos, três ganchos de tipos diferentes e os cinco beats na ordem', () => {
    const parsed = CreativeBrief.parse(brief([c1, c2, c3]));
    expect(parsed.concepts).toHaveLength(3);
    expect(creativePairs(parsed)).toHaveLength(9);
  });

  it('é estrito e sem campo opcional (o JSON Schema que o modelo cumpre)', () => {
    expect(CreativeBrief.safeParse({ ...brief([c1]), extra: 1 }).success).toBe(false);
    const schema = z.toJSONSchema(CreativeBrief) as {
      additionalProperties?: unknown;
      required?: string[];
    };
    expect(schema.additionalProperties).toBe(false);
    expect(schema.required).toEqual(['sprint_id', 'product', 'concepts', 'naming', 'est_cost_usd']);
  });

  it('um conceito novo que muda só UMA das cinco dimensões não é conceito novo: dois vídeos do mesmo conceito', () => {
    const same = concept('c2', { setting: 'garage' }); // difere só no cenário
    const result = CreativeBrief.safeParse(brief([c1, same]));
    expect(result.success).toBe(false);
    expect(JSON.stringify(result.error?.issues)).toContain('muda só 1 das cinco dimensões');
  });

  it('trocar só a linha "o que este conceito testa" no ângulo não muda o ângulo', () => {
    const onlyTestsLine = concept('c2', {
      angle: 'organization - tests: another hypothesis',
      persona: 'student',
    });
    const problems = briefProblems({ concepts: [c1, onlyTestsLine] as never });
    expect(problems.map((p) => p.message).join('\n')).toContain('muda só 1 das cinco dimensões');
    expect(dimensionsDiffering(c1 as never, onlyTestsLine as never)).toEqual(['persona']);
  });

  it('a distinção ignora acento, caixa e pontuação', () => {
    expect(normalizeDimension('  Demonstração, ao VIVO! ')).toBe('demonstracao ao vivo');
    const accented = concept('c2', { format: 'SPOKEN  UGC!', persona: 'Busy Mom' });
    expect(dimensionsDiffering(c1 as never, accented as never)).toEqual([]);
  });

  it('exige três ganchos de TIPOS diferentes e ids únicos', () => {
    const dup = concept(
      'c1',
      {},
      {
        hooks: [hooks[0], { ...hooks[1], type: 'question' }, hooks[2]],
      },
    );
    expect(CreativeBrief.safeParse(brief([dup])).success).toBe(false);
    const sameId = concept('c1', {}, { hooks: [hooks[0], { ...hooks[1], id: 'h1' }, hooks[2]] });
    expect(CreativeBrief.safeParse(brief([sameId])).success).toBe(false);
    const two = concept('c1', {}, { hooks: [hooks[0], hooks[1]] });
    expect(CreativeBrief.safeParse(brief([two])).success).toBe(false);
  });

  it('os cinco beats vêm na ordem da ficha, com tempos que andam para a frente e fecham a duração pedida', () => {
    const swapped = concept(
      'c1',
      {},
      {
        beats: [
          beat('problem', '0-3s'),
          beat('hook', '3-7s'),
          beat('demo', '7-15s', { fact_ids: [FACT_A] }),
          beat('proof', '15-20s', { fact_ids: [FACT_A] }),
          beat('cta', '20-25s'),
        ],
      },
    );
    expect(briefProblems({ concepts: [swapped] as never }).length).toBeGreaterThan(0);

    const overlap = concept(
      'c1',
      {},
      {
        beats: [
          beat('hook', '0-3s'),
          beat('problem', '2-7s'),
          beat('demo', '7-15s', { fact_ids: [FACT_A] }),
          beat('proof', '15-20s', { fact_ids: [FACT_A] }),
          beat('cta', '20-25s'),
        ],
      },
    );
    expect(
      briefProblems({ concepts: [overlap] as never })
        .map((p) => p.message)
        .join('\n'),
    ).toContain('começa antes de o anterior acabar');

    const late = concept('c1');
    late.video_brief = { ...late.video_brief, length_s: 40 };
    expect(
      briefProblems({ concepts: [late] as never })
        .map((p) => p.message)
        .join('\n'),
    ).toContain('os beats terminam em 25 s, mas o vídeo pede 40 s');

    const notFromZero = concept(
      'c1',
      {},
      {
        beats: [
          beat('hook', '1-3s'),
          beat('problem', '3-7s'),
          beat('demo', '7-15s', { fact_ids: [FACT_A] }),
          beat('proof', '15-20s', { fact_ids: [FACT_A] }),
          beat('cta', '20-25s'),
        ],
      },
    );
    expect(
      briefProblems({ concepts: [notFromZero] as never })
        .map((p) => p.message)
        .join('\n'),
    ).toContain('o gancho começa em 0 s');

    const badTime = concept(
      'c1',
      {},
      {
        beats: [
          beat('hook', 'zero a três'),
          beat('problem', '3-7s'),
          beat('demo', '7-15s', { fact_ids: [FACT_A] }),
          beat('proof', '15-20s', { fact_ids: [FACT_A] }),
          beat('cta', '20-25s'),
        ],
      },
    );
    expect(CreativeBrief.safeParse(brief([badTime])).success).toBe(false);
    expect(parseBeatTime('0-3s')).toEqual({ start: 0, end: 3 });
    expect(parseBeatTime('7.5-15s')).toEqual({ start: 7.5, end: 15 });
    expect(parseBeatTime('5-5s')).toBeNull();
    expect(parseBeatTime('3-1s')).toBeNull();
  });

  it('demonstração e prova dizem o que o produto FAZ: sem fato por trás, sem frase (INV-020 no roteiro)', () => {
    const noFact = concept(
      'c1',
      {},
      {
        beats: [
          beat('hook', '0-3s'),
          beat('problem', '3-7s'),
          beat('demo', '7-15s'),
          beat('proof', '15-20s', { fact_ids: [FACT_A] }),
          beat('cta', '20-25s'),
        ],
      },
    );
    const result = CreativeBrief.safeParse(brief([noFact]));
    expect(result.success).toBe(false);
    expect(JSON.stringify(result.error?.issues)).toContain('sem fato, sem frase');
  });

  it('apresentador de IA exige a divulgação de IA (G-116)', () => {
    const ai = concept('c1', {}, { production_mode: 'AI_PRESENTER_DEMO', ai_disclosure: false });
    expect(CreativeBrief.safeParse(brief([ai])).success).toBe(false);
    expect(
      CreativeBrief.safeParse(
        brief([concept('c1', {}, { production_mode: 'AI_PRESENTER_DEMO', ai_disclosure: true })]),
      ).success,
    ).toBe(true);
  });

  it('a iteração tem pai e muda no máximo UMA dimensão dele; o conceito novo não tem pai', () => {
    const iteration = concept(
      'c2',
      { setting: 'garage' },
      { type: 'iteration', parent_concept_id: 'c1' },
    );
    expect(CreativeBrief.safeParse(brief([c1, iteration])).success).toBe(true);

    const tooFar = concept(
      'c2',
      { setting: 'garage', persona: 'student' },
      { type: 'iteration', parent_concept_id: 'c1' },
    );
    expect(JSON.stringify(CreativeBrief.safeParse(brief([c1, tooFar])).error?.issues)).toContain(
      'uma iteração muda o gancho ou uma dimensão',
    );

    const orphan = concept(
      'c2',
      { setting: 'garage' },
      { type: 'iteration', parent_concept_id: null },
    );
    expect(CreativeBrief.safeParse(brief([c1, orphan])).success).toBe(false);
    const newWithParent = concept(
      'c2',
      { setting: 'garage', persona: 'student' },
      { parent_concept_id: 'c1' },
    );
    expect(CreativeBrief.safeParse(brief([c1, newWithParent])).success).toBe(false);
    // O pai pode ser de um sprint anterior (o validador do runtime confere): fora do brief, o contrato não o conhece.
    const fromHistory = concept('c2', {}, { type: 'iteration', parent_concept_id: 'c9' });
    expect(CreativeBrief.safeParse(brief([fromHistory])).success).toBe(true);
  });

  it('`distinct_from` não pode mentir: diz mudar uma dimensão que no brief tem o mesmo valor', () => {
    const liar = concept(
      'c2',
      { format: 'demo without speech', persona: 'student' },
      {
        distinct_from: [{ concept_id: 'c1', dimensions_changed: ['format', 'persona', 'setting'] }],
      },
    );
    const result = CreativeBrief.safeParse(brief([c1, liar]));
    expect(result.success).toBe(false);
    expect(result.error?.issues.map((i) => i.message).join('\n')).toContain(
      'diz diferir de c1 em "setting"',
    );
    const honest = concept(
      'c2',
      { format: 'demo without speech', persona: 'student' },
      {
        distinct_from: [{ concept_id: 'c1', dimensions_changed: ['format', 'persona'] }],
      },
    );
    expect(CreativeBrief.safeParse(brief([c1, honest])).success).toBe(true);
  });

  it('ids de conceito únicos; no máximo cinco conceitos; vídeo vertical', () => {
    expect(
      CreativeBrief.safeParse(brief([c1, concept('c1', { format: 'x', persona: 'y' })])).success,
    ).toBe(false);
    const six = [1, 2, 3, 4, 5, 6].map((n) =>
      concept(`c${n}`, { angle: `a${n}`, format: `f${n}`, persona: `p${n}` }),
    );
    expect(CreativeBrief.safeParse(brief(six)).success).toBe(false);
    const horizontal = concept('c1', {}, { video_brief: { ...c1.video_brief, aspect: '16:9' } });
    expect(CreativeBrief.safeParse(brief([horizontal])).success).toBe(false);
  });

  it('o roteiro de UM vídeo leva o gancho escolhido no lugar do primeiro beat', () => {
    const parsed = CreativeBrief.parse(brief([c1]));
    const concept1 = parsed.concepts[0]!;
    const script = scriptOf(concept1, concept1.hooks[1]!);
    expect(script.hook.id).toBe('h2');
    expect(script.beats[0]).toMatchObject({
      beat: 'hook',
      spoken: 'This fits any shelf.',
      on_screen: 'Fits any shelf',
      visual: 'prateleira cheia',
    });
    expect(script.beats[1]).toEqual(concept1.beats[1]);
    expect(script.concept.concept_id).toBe('c1');
    expect(scriptFactIds(script).sort()).toEqual([FACT_A, FACT_B].sort());
    const texts = scriptTexts(script).map((t) => t.text);
    expect(texts).toContain('This fits any shelf.');
    expect(texts).toContain('Shop now');
    expect(texts).not.toContain('');
  });
});

// --- A proposta e a API ------------------------------------------------------------------------------------------------------

describe('video.generate', () => {
  const ok = {
    target: { type: 'creative', creativeId: CREATIVE, productId: PRODUCT },
    payload: {
      creativeId: CREATIVE,
      provider: 'kling',
      lengthSeconds: 15,
      estimateUsdMicros: 1_260_000,
    },
  };

  it('tem contrato, risco baixo (o risco é o dinheiro, e quem o limita são os tetos) e é estrita', () => {
    expect(PROPOSAL_CONTRACTS['video.generate'].risk).toBe('low');
    expect(parseProposalParts('video.generate', ok)).toEqual(ok);
    for (const bad of [
      { ...ok, payload: { ...ok.payload, provider: 'sora' } },
      { ...ok, payload: { ...ok.payload, estimateUsdMicros: 1.5 } },
      { ...ok, payload: { ...ok.payload, estimateUsdMicros: -1 } },
      { ...ok, payload: { ...ok.payload, lengthSeconds: 0 } },
      { ...ok, payload: { ...ok.payload, prompt: 'faça o vídeo' } },
      { ...ok, target: { ...ok.target, type: 'product' } },
    ]) {
      expect(() => parseProposalParts('video.generate', bad), JSON.stringify(bad)).toThrow();
    }
  });
});

describe('DTOs da API de criativos', () => {
  it('a lista aceita filtros e limite com teto; a revisão exige o estado que o dono viu', () => {
    expect(CreativeListQuery.parse({})).toMatchObject({ limit: 50 });
    expect(
      CreativeListQuery.parse({ product: PRODUCT, status: 'in_review', limit: '20' }).limit,
    ).toBe(20);
    expect(CreativeListQuery.safeParse({ limit: 201 }).success).toBe(false);
    expect(CreativeListQuery.safeParse({ status: 'aprovado' }).success).toBe(false);

    expect(
      CreativeReviewRequest.parse({ decision: 'approve', expectedStatus: 'in_review' }),
    ).toEqual({
      decision: 'approve',
      expectedStatus: 'in_review',
    });
    expect(
      CreativeReviewRequest.parse({
        decision: 'reject',
        reasons: ['wrong_product', 'claim'],
        note: ' sem produto ',
        expectedStatus: 'in_review',
      }),
    ).toMatchObject({ note: 'sem produto' });
    expect(CreativeReviewRequest.safeParse({ decision: 'approve' }).success).toBe(false);
    expect(
      CreativeReviewRequest.safeParse({ decision: 'maybe', expectedStatus: 'in_review' }).success,
    ).toBe(false);
    expect(
      CreativeReviewRequest.safeParse({
        decision: 'reject',
        reasons: ['cor'],
        expectedStatus: 'in_review',
      }).success,
    ).toBe(false);
  });

  it('o pedido de uma rodada aceita um provedor (rodada normal) ou dois (bake-off), nunca três nem o desconhecido', () => {
    expect(CreativesRequestBody.parse({})).toEqual({});
    expect(CreativesRequestBody.parse({ providers: ['kling', 'veo'] }).providers).toHaveLength(2);
    expect(CreativesRequestBody.safeParse({ providers: ['kling', 'veo', 'fake'] }).success).toBe(
      false,
    );
    expect(CreativesRequestBody.safeParse({ providers: [] }).success).toBe(false);
    expect(CreativesRequestBody.safeParse({ providers: ['sora'] }).success).toBe(false);
  });

  it('o relatório não inventa a média: sem aprovado, o custo por aprovado é nulo', () => {
    const group = {
      key: 'kling',
      requested: 15,
      generated: 14,
      failed: 1,
      checksPassed: 11,
      auditPassed: 10,
      approved: 0,
      rejected: 2,
      costUsdMicros: 17_640_000,
      costPerGeneratedUsdMicros: 1_260_000,
      costPerApprovedUsdMicros: null,
      avgSecondsToReady: 42,
    };
    const { key: _key, ...totals } = group;
    expect(
      CreativeReport.parse({ by: 'provider', groups: [group], totals }).groups[0]
        ?.costPerApprovedUsdMicros,
    ).toBeNull();
    expect(CreativeReport.safeParse({ by: 'product', groups: [], totals }).success).toBe(false);
  });

  it('o resumo por produto traz os onze estados (todos, com zero) e recusa um estado que não existe ou falta', () => {
    const counts = Object.fromEntries(CREATIVE_STATUSES.map((status) => [status, 0]));
    const card = {
      productId: PRODUCT,
      title: 'Organizador de geladeira',
      stage: 'CREATIVES',
      total: 0,
      counts,
      run: null,
      canRequest: false,
      lastActivityAt: null,
    };
    expect(CreativesSummaryResponse.parse({ products: [card], inReview: 0 }).products).toHaveLength(
      1,
    );
    const { in_review: _gone, ...missing } = counts;
    expect(
      CreativesSummaryResponse.safeParse({
        products: [{ ...card, counts: missing }],
        inReview: 0,
      }).success,
    ).toBe(false);
    expect(
      CreativesSummaryResponse.safeParse({
        products: [{ ...card, counts: { ...counts, aprovadinho: 1 } }],
        inReview: 0,
      }).success,
    ).toBe(false);
    expect(
      CreativesSummaryResponse.safeParse({
        products: [
          { ...card, run: { id: CREATIVE, state: 'done', step: null, blockReason: null } },
        ],
        inReview: 0,
      }).success,
    ).toBe(false);
  });

  it('as opções do pedido dizem a licença e o preço de cada provedor, em micro-dólar inteiro', () => {
    const options = {
      concepts: 5,
      hooksPerConcept: 3,
      defaultProvider: 'kling',
      minApprovedForTest: 3,
      providers: [
        {
          id: 'kling',
          commercialUseOk: false,
          verified: false,
          pricePerSecondUsdMicros: 84_000,
          allowedSeconds: [5, 10],
        },
      ],
      simulated: false,
    };
    expect(CreativesOptionsResponse.parse(options).providers[0]?.commercialUseOk).toBe(false);
    for (const bad of [
      { ...options, providers: [{ ...options.providers[0], pricePerSecondUsdMicros: 0.084 }] },
      { ...options, providers: [{ ...options.providers[0], allowedSeconds: [] }] },
      { ...options, providers: [{ ...options.providers[0], id: 'sora' }] },
      { ...options, concepts: 0 },
    ]) {
      expect(CreativesOptionsResponse.safeParse(bad).success).toBe(false);
    }
  });

  it('o detalhe não carrega ids de fato nem texto cru do provedor: só o que o Alfred mediu', () => {
    const keys = Object.keys((CreativeDetail.shape.script as z.ZodObject).shape);
    expect(keys.sort()).toEqual(['assetsNeeded', 'beats', 'captions', 'cta', 'shots', 'voice']);
  });
});
