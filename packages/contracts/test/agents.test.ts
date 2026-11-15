/**
 * Contratos de saída dos agentes (IMPLEMENTATION.md §8.3, C-15): o formato é estrito, frase sem fato não existe
 * (INV-020), o A2 não copia (15 palavras), o veredicto do A5 é coerente com os problemas e todo schema vira um JSON
 * Schema em que nenhum campo é opcional (o que o modelo cumpre com mais confiabilidade). INV-005.
 */
import { describe, expect, it } from 'vitest';
import { z } from 'zod';
import {
  AGENT_OUTPUTS,
  AgentJob,
  CreativeAuditJob,
  AuditVerdict,
  CopyDoc,
  EvidencePack,
  HtmlFragment,
  IntelBrief,
  MAX_HTML_BYTES,
  SUPPORTING_FACT_CLASSES,
  pageClaims,
  wordCount,
} from '../src/agents';

const FACT_A = '0197a5c0-0000-7000-8000-00000000000a';
const FACT_B = '0197a5c0-0000-7000-8000-00000000000b';

const intel = {
  source_mode: 'owner_submission',
  source_urls: ['https://supplier.example/item/1'],
  retrieved_at: '2026-10-20T12:00:00.000Z',
  product: {
    title_working: 'Collapsible Silicone Colander',
    category: 'kitchen',
    source_url: 'https://supplier.example/item/1',
    supplier: 'cj',
  },
  facts: [
    {
      key: 'dimensions.height',
      value: '4.3',
      unit: 'in',
      class: 'FACT',
      source: 'supplier_page',
      note: null,
    },
  ],
  landed_cost_cents: 620,
  price_floor_cents: 1860,
  kit_only: false,
  duplicates: [],
  compliance_flags: [{ flag: 'ip', severity: 'green', evidence: 'sem marca de terceiros' }],
  score: { demand: { points: 14, max: 20, evidence: 'busca estável' } },
  total: 72,
  decision: 'TEST',
  missing_data: [],
  open_questions: [],
};

const evidence = {
  phase: 'extracted',
  candidates: [],
  queries: ['collapsible colander'],
  competitors: [
    {
      url: 'https://shop.example/colander',
      name: 'ShopEx',
      price_cents: 1499,
      bundle: null,
      guarantee: null,
      shipping_promise: null,
      reviews: 120,
      rating: 4.5,
      page_structure: ['hero', 'benefits'],
      fetched_at: '2026-10-10T12:00:00Z',
    },
  ],
  ads: [],
  customer_language: [
    { phrase: 'saves so much space in my drawer', type: 'result', source: 'review' },
  ],
  objections: [{ theme: 'durabilidade', count: 4, examples: ['does it hold up to heat'] }],
  price_band: { low_cents: 999, median_cents: 1499, high_cents: 1999 },
  dominant_angles: ['space_saving'],
  angle_gaps: ['gift'],
  summary: 'Concorrentes vendem por espaço; ninguém mostra a escala.',
};

const copy: z.input<typeof CopyDoc> = {
  status: 'OK',
  strategy: {
    awareness: 'problem_aware',
    angle: 'space_saving',
    backup_angle: 'organization',
    offer: { offer_id: null, bundle: null, guarantee: null },
    season_frame: null,
    rationale: 'Dor de gaveta cheia.',
    evidence_refs: ['evidence.dominant_angles[0]'],
  },
  page: {
    headline: 'Folds flat. Fits any drawer.',
    subheadline: 'A colander that collapses to 2 inches.',
    benefits: [
      { text: 'Collapses to 2 in', fact_ids: [FACT_A] },
      { text: 'Heat-safe silicone', fact_ids: [FACT_A, FACT_B] },
      { text: 'Dishwasher friendly', fact_ids: [FACT_B] },
    ],
    how_it_works: [{ step: 'Pull the rim up', fact_ids: [FACT_A] }],
    use_cases: [],
    objections: [{ objection: 'Is it sturdy?', answer: 'Rated to 450 F.', fact_ids: [FACT_B] }],
    faq: [
      { q: 'Size?', a: '4.3 in tall.', fact_ids: [FACT_A] },
      { q: 'Material?', a: 'Silicone.', fact_ids: [FACT_B] },
      { q: 'Returns?', a: '30 days.', fact_ids: [FACT_A] },
    ],
    shipping_line: 'Ships in 8 to 15 business days.',
    guarantee_line: null,
    cta: 'Add to cart',
  },
  ad_blocks: {
    headlines_by_awareness: { problem_aware: [], solution_aware: [], product_aware: [] },
    primary_texts: { short: 'a', medium: 'b', long: 'c' },
  },
  seo: { title_tag: 'Collapsible Colander', meta_description: 'Folds flat.' },
  dropped_claims: [],
  facts_needed: [],
};

const html = {
  html: '<div class="hf-promise"><h2>Hi</h2><p>There</p></div>',
  bytes: 55,
  sections: ['promise'],
  images_used: [],
  missing_assets: [{ need: 'foto em escala', why: 'sem imagem', for_agent: 'creative-director' }],
  validation_report: { passed: true, errors: [], self_check: [] },
};

const verdict = (over: Record<string, unknown>) => ({
  target: { type: 'pdp', ref: 'artifact:1' },
  verdict: 'PASS',
  issues: [],
  legal_review_suggested: false,
  checked_at: '2026-10-10T12:00:00Z',
  inputs_hash: 'abc',
  ...over,
});
const issue = (check: string, severity = 'medium') => ({
  rule_id: `R-${check}`,
  check,
  severity,
  location: 'page.headline',
  quote: 'x',
  evidence: 'y',
  fix: 'z',
});

describe('formato estrito (INV-005)', () => {
  it.each([
    ['IntelBrief', IntelBrief, intel],
    ['EvidencePack', EvidencePack, evidence],
    ['CopyDoc', CopyDoc, copy],
    ['HtmlFragment', HtmlFragment, html],
    ['AuditVerdict', AuditVerdict, verdict({})],
  ] as const)('%s aceita o exemplo e recusa campo a mais ou ausente', (_name, schema, ok) => {
    expect(schema.safeParse(ok).success).toBe(true);
    expect(schema.safeParse({ ...ok, extra: 1 }).success).toBe(false);
    const [firstKey] = Object.keys(ok);
    const { [firstKey as string]: _dropped, ...rest } = ok as Record<string, unknown>;
    expect(schema.safeParse(rest).success).toBe(false);
  });

  it('IntelBrief: pontuação fora de 0 a 100 e decisão desconhecida são recusadas', () => {
    expect(IntelBrief.safeParse({ ...intel, total: 101 }).success).toBe(false);
    expect(IntelBrief.safeParse({ ...intel, decision: 'MAYBE' }).success).toBe(false);
  });

  it('IntelBrief: sem custo unitário o custo posto é null (o A1 para e pergunta)', () => {
    const stopped = {
      ...intel,
      landed_cost_cents: null,
      price_floor_cents: null,
      decision: 'ASK_OWNER',
    };
    expect(IntelBrief.safeParse(stopped).success).toBe(true);
    expect(IntelBrief.safeParse({ ...intel, landed_cost_cents: 6.2 }).success).toBe(false); // centavos são inteiros (INV-010)
  });

  it('IntelBrief v2 (M5a): source_mode, retrieved_at, NEEDS_DATA e missing_data', () => {
    // source_mode fora do par e retrieved_at sem fuso são recusados.
    expect(IntelBrief.safeParse({ ...intel, source_mode: 'random' }).success).toBe(false);
    expect(IntelBrief.safeParse({ ...intel, retrieved_at: '2026-10-20' }).success).toBe(false);
    // O modo descoberta e a decisão NEEDS_DATA com o que falta passam.
    const needs = {
      ...intel,
      source_mode: 'proactive_discovery',
      landed_cost_cents: null,
      price_floor_cents: null,
      decision: 'NEEDS_DATA',
      missing_data: [
        { field: 'unit_cost', reason: 'o fornecedor não publica', who: 'owner_decision_required' },
      ],
    };
    expect(IntelBrief.safeParse(needs).success).toBe(true);
    // `who` fora do par é recusado.
    expect(
      IntelBrief.safeParse({ ...needs, missing_data: [{ field: 'x', reason: 'y', who: 'nobody' }] })
        .success,
    ).toBe(false);
  });
});

describe('A2 em duas fases (D-20): listar quem anuncia, e só depois extrair os marcados', () => {
  const candidate = {
    url: 'https://rival.example/p/colander',
    name: 'Rival Colander',
    platform: 'facebook',
    days_running: 73,
    ad_format: 'video',
    offer: 'Buy 2, get 1 free',
  };
  const listing = { ...evidence, phase: 'candidates', candidates: [candidate], competitors: [] };

  it('a fase `candidates` leva a lista de quem anuncia; a oferta segue o limite de 15 palavras', () => {
    expect(EvidencePack.parse(listing).candidates).toHaveLength(1);
    const long = Array.from({ length: 16 }, (_, i) => `w${i}`).join(' ');
    expect(
      EvidencePack.safeParse({ ...listing, candidates: [{ ...candidate, offer: long }] }).success,
    ).toBe(false);
    expect(
      EvidencePack.safeParse({ ...listing, candidates: [{ ...candidate, offer: null }] }).success,
    ).toBe(true);
  });

  it('no máximo 8 candidatos, a fase é obrigatória e só `candidates`/`extracted` valem', () => {
    const nine = Array.from({ length: 9 }, () => candidate);
    expect(EvidencePack.safeParse({ ...listing, candidates: nine }).success).toBe(false);
    const { phase: _omit, ...noPhase } = listing;
    expect(EvidencePack.safeParse(noPhase).success).toBe(false);
    expect(EvidencePack.safeParse({ ...listing, phase: 'tudo' }).success).toBe(false);
  });

  it('o job do A2 leva os concorrentes marcados só na extração (1 a 8 endereços; campo extra é recusado)', () => {
    const base = {
      runId: '0197a5c0-0000-7000-8000-0000000000a1',
      stepId: '0197a5c0-0000-7000-8000-0000000000a2',
      stepKey: 'research',
      attempt: 1,
      agent: 'A2',
      productId: '0197a5c0-0000-7000-8000-0000000000a3',
      correlationId: '0197a5c0-0000-7000-8000-0000000000a4',
      intake: {
        sourceUrl: 'https://supplier.example/item/1',
        supplier: 'cj',
        market: 'US',
        notes: '',
        unitCostCents: 610,
        sourceMode: 'owner_submission',
        discovery: null,
      },
      inputs: [],
      retryNote: null,
      reworkOfTask: null,
    };
    expect(AgentJob.parse(base).competitorSelection).toBeNull();
    expect(
      AgentJob.parse({ ...base, competitorSelection: { urls: [candidate.url] } })
        .competitorSelection,
    ).toEqual({ urls: [candidate.url] });
    expect(AgentJob.safeParse({ ...base, competitorSelection: { urls: [] } }).success).toBe(false);
    expect(
      AgentJob.safeParse({ ...base, competitorSelection: { urls: [candidate.url], x: 1 } }).success,
    ).toBe(false);
  });
});

describe('A2 não copia (caso obrigatório da avaliação)', () => {
  const phrase = (n: number) => Array.from({ length: n }, (_, i) => `word${i}`).join(' ');

  it('15 palavras passam; 16 são recusadas, em cada lugar onde cabe texto de terceiro', () => {
    const lang = (p: string) => ({
      ...evidence,
      customer_language: [{ phrase: p, type: 'problem', source: 's' }],
    });
    expect(EvidencePack.safeParse(lang(phrase(15))).success).toBe(true);
    expect(EvidencePack.safeParse(lang(phrase(16))).success).toBe(false);
    const ex = (p: string) => ({
      ...evidence,
      objections: [{ theme: 't', count: 1, examples: [p] }],
    });
    expect(EvidencePack.safeParse(ex(phrase(16))).success).toBe(false);
    const ad = (p: string) => ({
      ...evidence,
      ads: [
        {
          source: 'meta',
          url: 'u',
          days_running: 40,
          format: 'video',
          hook_type: 'h',
          angle: 'a',
          awareness: 'problem_aware',
          offer: p,
        },
      ],
    });
    expect(EvidencePack.safeParse(ad(phrase(16))).success).toBe(false);
  });

  it('sem concorrente com preço o price_band é null', () => {
    expect(EvidencePack.safeParse({ ...evidence, price_band: null }).success).toBe(true);
  });
});

describe('frase sem fato não existe (INV-020)', () => {
  it('toda frase da página exige ao menos um fato', () => {
    const bad = structuredClone(copy);
    bad.page.benefits[0] = { text: 'Collapses to 2 in', fact_ids: [] };
    expect(CopyDoc.safeParse(bad).success).toBe(false);
    const notUuid = structuredClone(copy);
    notUuid.page.faq[0] = { q: 'q', a: 'a', fact_ids: ['not-a-uuid'] };
    expect(CopyDoc.safeParse(notUuid).success).toBe(false);
  });

  it('status OK pede de 3 a 6 benefícios e de 3 a 8 perguntas', () => {
    const few = structuredClone(copy);
    few.page.benefits = few.page.benefits.slice(0, 2);
    expect(CopyDoc.safeParse(few).success).toBe(false);
    const faq = structuredClone(copy);
    faq.page.faq = faq.page.faq.slice(0, 2);
    expect(CopyDoc.safeParse(faq).success).toBe(false);
  });

  it('THIN_FACTS entrega a página vazia e diz quais fatos faltam; sem dizer, é recusado', () => {
    const thin = structuredClone(copy);
    thin.status = 'THIN_FACTS';
    thin.page = {
      ...thin.page,
      headline: '',
      subheadline: '',
      benefits: [],
      how_it_works: [],
      objections: [],
      faq: [],
      cta: '',
    };
    expect(CopyDoc.safeParse(thin).success).toBe(false);
    thin.facts_needed = ['material', 'dimensões'];
    expect(CopyDoc.safeParse(thin).success).toBe(true);
  });

  it('só FACT e INFERENCE sustentam texto de venda', () => {
    expect([...SUPPORTING_FACT_CLASSES]).toEqual(['FACT', 'INFERENCE']);
  });

  it('pageClaims numera as frases da página na ordem em que aparecem', () => {
    const claims = pageClaims(CopyDoc.parse(copy));
    expect(claims.map((c) => c.claimId)).toEqual([
      'c01',
      'c02',
      'c03',
      'c04',
      'c05',
      'c06',
      'c07',
      'c08',
    ]);
    expect(claims[0]).toEqual({
      claimId: 'c01',
      location: 'benefits[0]',
      text: 'Collapses to 2 in',
      factIds: [FACT_A],
    });
    expect(claims.at(-1)?.location).toBe('faq[2].a');
    expect(claims.every((c) => c.factIds.length > 0)).toBe(true);
  });
});

describe('HtmlFragment', () => {
  it('ADR-060 · theme_gaps: página antiga sem o campo lê como vazio; erro da aula de 1 a 9 ou null; no máximo 12', () => {
    expect(HtmlFragment.parse(html).theme_gaps).toEqual([]);
    const gap = {
      missing: 'sticky add-to-cart on mobile',
      class_mistake: 7,
      effect: 'O botão some.',
    };
    expect(HtmlFragment.safeParse({ ...html, theme_gaps: [gap] }).success).toBe(true);
    expect(
      HtmlFragment.safeParse({ ...html, theme_gaps: [{ ...gap, class_mistake: null }] }).success,
    ).toBe(true);
    for (const bad of [0, 10, 1.5]) {
      expect(
        HtmlFragment.safeParse({ ...html, theme_gaps: [{ ...gap, class_mistake: bad }] }).success,
      ).toBe(false);
    }
    expect(HtmlFragment.safeParse({ ...html, theme_gaps: [{ ...gap, missing: '' }] }).success).toBe(
      false,
    );
    expect(
      HtmlFragment.safeParse({ ...html, theme_gaps: Array.from({ length: 13 }, () => gap) })
        .success,
    ).toBe(false);
  });

  it('o HTML passa de 60 KB: recusado', () => {
    expect(MAX_HTML_BYTES).toBe(61_440);
    expect(HtmlFragment.safeParse({ ...html, html: 'x'.repeat(MAX_HTML_BYTES + 1) }).success).toBe(
      false,
    );
  });

  it('seção desconhecida e imagem sem alt são recusadas', () => {
    expect(HtmlFragment.safeParse({ ...html, sections: ['banner'] }).success).toBe(false);
    const img = { url: 'https://cdn.shopify.com/a.jpg', alt: '', role: 'in_use' };
    expect(HtmlFragment.safeParse({ ...html, images_used: [img] }).success).toBe(false);
  });
});

describe('AuditVerdict: o veredicto é coerente com os problemas', () => {
  it('PASS só com zero problemas', () => {
    expect(AuditVerdict.safeParse(verdict({ issues: [issue('C1')] })).success).toBe(false);
  });

  it('REWORK exige problema e não admite C3 a C8 nem gravidade block', () => {
    expect(AuditVerdict.safeParse(verdict({ verdict: 'REWORK', issues: [] })).success).toBe(false);
    expect(
      AuditVerdict.safeParse(verdict({ verdict: 'REWORK', issues: [issue('C1')] })).success,
    ).toBe(true);
    for (const check of ['C3', 'C4', 'C5', 'C6', 'C7', 'C8']) {
      expect(
        AuditVerdict.safeParse(verdict({ verdict: 'REWORK', issues: [issue(check)] })).success,
        check,
      ).toBe(false);
    }
    expect(
      AuditVerdict.safeParse(verdict({ verdict: 'REWORK', issues: [issue('C2', 'block')] }))
        .success,
    ).toBe(false);
  });

  it('BLOCK exige o problema; vale também para C1 (a correção pede um fato que não temos)', () => {
    expect(AuditVerdict.safeParse(verdict({ verdict: 'BLOCK', issues: [] })).success).toBe(false);
    expect(
      AuditVerdict.safeParse(verdict({ verdict: 'BLOCK', issues: [issue('C3', 'block')] })).success,
    ).toBe(true);
    expect(
      AuditVerdict.safeParse(verdict({ verdict: 'BLOCK', issues: [issue('C1', 'high')] })).success,
    ).toBe(true);
  });
});

describe('JSON Schema para o modelo', () => {
  const objects = (node: unknown, path = '$'): [string, Record<string, unknown>][] => {
    if (Array.isArray(node)) return node.flatMap((n, i) => objects(n, `${path}[${i}]`));
    if (node === null || typeof node !== 'object') return [];
    const record = node as Record<string, unknown>;
    const here: [string, Record<string, unknown>][] = record.properties ? [[path, record]] : [];
    return [...here, ...Object.entries(record).flatMap(([k, v]) => objects(v, `${path}.${k}`))];
  };

  it.each(Object.entries(AGENT_OUTPUTS))(
    '%s: todo objeto é fechado e todo campo é obrigatório',
    (agent, def) => {
      const json = z.toJSONSchema(def.schema, { io: 'output' });
      const found = objects(json);
      expect(found.length, agent).toBeGreaterThan(0);
      for (const [path, node] of found) {
        const keys = Object.keys(node.properties as object).sort();
        expect(
          [...((node.required as string[] | undefined) ?? [])].sort(),
          `${agent} ${path}`,
        ).toEqual(keys);
        expect(node.additionalProperties, `${agent} ${path}`).toBe(false);
      }
    },
  );

  it('o registro liga cada agente ao tipo de artefato que ele produz', () => {
    expect(
      Object.fromEntries(Object.entries(AGENT_OUTPUTS).map(([k, v]) => [k, v.artifact])),
    ).toEqual({
      A1: 'intel_brief',
      A2: 'evidence_pack',
      A3: 'copy',
      A4: 'html',
      A5: null,
      A6: 'creative_brief',
      A7: 'ad_plan',
      A8: null,
      A9: null,
      A10: null,
      A11: null,
    });
  });
});

describe('contagem de palavras', () => {
  it('separa por espaço em branco e ignora bordas', () => {
    expect(wordCount('  uma  frase\tcom\nquebra ')).toBe(4);
    expect(wordCount('')).toBe(0);
  });
});

describe('AgentJob: o que o orquestrador entrega ao runtime de agentes', () => {
  const job = {
    runId: '0197a5c0-0000-7000-8000-0000000000a1',
    stepId: '0197a5c0-0000-7000-8000-0000000000a2',
    stepKey: 'copy',
    attempt: 2,
    agent: 'A3',
    productId: '0197a5c0-0000-7000-8000-0000000000a3',
    correlationId: '0197a5c0-0000-7000-8000-0000000000a4',
    intake: {
      sourceUrl: 'https://supplier.example/item/1',
      supplier: 'cj',
      market: 'US',
      notes: 'herói do Q4',
      unitCostCents: 620,
      sourceMode: 'owner_submission',
      discovery: null,
    },
    inputs: [
      {
        stepKey: 'intel',
        kind: 'intel_brief',
        artifactId: '0197a5c0-0000-7000-8000-0000000000a5',
        version: 1,
      },
    ],
    retryNote: null,
    reworkOfTask: '0197a5c0-0000-7000-8000-0000000000a6',
  };

  it('aceita o job completo e o intake é o payload de product.submitted', () => {
    // sem rodada de criativos o job fica com `creativeRound: null` (os fluxos de venda não a têm)
    expect(AgentJob.parse(job)).toEqual({
      ...job,
      creativeRound: null,
      competitorSelection: null,
      adPlan: null,
    });
  });

  it('é estrito: campo extra (ex.: uma credencial) e campo faltando são recusados', () => {
    expect(() => AgentJob.parse({ ...job, token: 'segredo' })).toThrow();
    const { retryNote: _omit, ...missing } = job;
    expect(() => AgentJob.parse(missing)).toThrow();
    expect(() => AgentJob.parse({ ...job, intake: { ...job.intake, extra: 1 } })).toThrow();
  });

  it('recusa agente, passo, tentativa e artefato inválidos', () => {
    expect(() => AgentJob.parse({ ...job, agent: 'A12' })).toThrow();
    expect(() => AgentJob.parse({ ...job, stepKey: 'Copy Final' })).toThrow();
    expect(() => AgentJob.parse({ ...job, attempt: 0 })).toThrow();
    expect(() =>
      AgentJob.parse({ ...job, inputs: [{ ...job.inputs[0], kind: 'video' }] }),
    ).toThrow();
  });
});

describe('CreativeAuditJob: a auditoria de UM vídeo (A5 sem passo de playbook; M5)', () => {
  const job = {
    creativeId: '0197a5c0-0000-7000-8000-0000000000c1',
    productId: '0197a5c0-0000-7000-8000-0000000000a3',
    correlationId: '0197a5c0-0000-7000-8000-0000000000a4',
  };

  it('leva só ids: o runtime lê o resto do banco', () => {
    expect(CreativeAuditJob.parse(job)).toEqual(job);
  });

  it('é estrito: campo extra (nada do provedor, nenhuma credencial) e campo faltando são recusados (INV-004)', () => {
    expect(() =>
      CreativeAuditJob.parse({ ...job, mediaUrl: 'https://cdn.example/x.mp4' }),
    ).toThrow();
    expect(() => CreativeAuditJob.parse({ ...job, token: 'segredo' })).toThrow();
    const { productId: _omit, ...missing } = job;
    expect(() => CreativeAuditJob.parse(missing)).toThrow();
    expect(() => CreativeAuditJob.parse({ ...job, creativeId: 'não-é-uuid' })).toThrow();
  });
});
