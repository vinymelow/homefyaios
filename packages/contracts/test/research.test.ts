/**
 * O contrato do Research (A11; M14; ADR-057 §5; G-197): `ResearchReport` e `ResearchDossier`. Dinheiro em centavos inteiros, toda evidência com
 * fonte e data, exatamente 3 hipóteses de lacuna, frase de cliente com menos de 15 palavras. A decisão que vale é a do código (`@homefy/core`).
 */
import { describe, expect, it } from 'vitest';
import {
  AGENT_OUTPUTS,
  RESEARCH_CONTRACT_VERSION,
  RESEARCH_GATES,
  ResearchDossier,
  ResearchReport,
  researchReportProblems,
} from '../src/agents';
import { DiscoveryCandidate, DiscoveryResearch } from '../src/api/discovery';

const at = '2026-11-10T12:00:00Z';
const evidence = (id: string, gate: (typeof RESEARCH_GATES)[number]) => ({
  id,
  gate,
  fact: `Fato medido do portão ${gate}`,
  source_tool: 'wh_search',
  source_url: 'https://purepath.example/products/glove',
  fetched_at: at,
  confidence: 'measured' as const,
});

const dossier = (over: Record<string, unknown> = {}): Record<string, unknown> => ({
  candidate_id: 'RS-2026-11-10-01',
  pool_ref: 'C01',
  product_name: 'Pet hair removal glove kit',
  niche: 'home',
  market: 'US',
  problem: {
    statement: 'O pelo do animal fica preso no tecido do sofá mesmo depois de aspirar.',
    moment: 'Logo depois de aspirar a sala',
    customer_words: [
      { phrase: 'the vacuum never gets it all', source_url: 'https://purepath.example/reviews' },
    ],
  },
  demand: {
    active_ads: 180,
    brands: ['purepath.example', 'magicbrush.example'],
    longest_running_days: 73,
    second_source: null,
  },
  competitors: [
    {
      brand: 'Pure Path',
      store_url: 'https://purepath.example',
      revenue_band_cents: { min: 3_000_000, max: 5_900_000 },
      store_created: '2026-01-15',
      trend: 'rising',
      top_ads: [
        {
          ad_url: 'https://ads.example/1',
          spend_cents: 3_900_000,
          reach: 120_000,
          days_running: 73,
          rank: 'top 1%',
        },
      ],
    },
  ],
  angle_map: [
    {
      ad_url: 'https://ads.example/1',
      audience: 'todos os donos de pets',
      moment: 'sofá cheio de pelo',
      promise: 'sofá limpo em segundos',
      proof: 'demonstração',
      objection: 'nenhuma',
    },
  ],
  gap_hypotheses: [
    {
      person: 'Quem já aspirou e ainda vê pelo no tecido',
      moment: 'Logo depois de aspirar',
      evidence: '0 de 9 anúncios falam com esse momento',
      survives: true,
    },
    {
      person: 'Dono de raça que solta muito pelo',
      moment: 'Pelo prensado na poltrona preferida',
      evidence: '1 de 9 anúncios',
      survives: true,
    },
    {
      person: 'Inquilino',
      moment: 'Na semana antes da vistoria de saída',
      evidence: '0 de 9 anúncios',
      survives: false,
    },
  ],
  economics: {
    competitor_price_cents: 4900,
    bundle: null,
    product_cost_cents: 700,
    shipping_cents: 400,
    cost_status: 'estimated',
  },
  saturation: { leader_active_ads: 180, leader_trend: 'rising' },
  gates: {
    demand: { score: 5, evidence_ids: ['E1'] },
    market_gap: { score: 4, evidence_ids: ['E2'] },
    supplier: { score: 3, evidence_ids: ['E3'] },
    compliance: { score: 5, evidence_ids: ['E4'] },
    creative_proof: { score: 5, evidence_ids: ['E5'] },
  },
  score: 88,
  decision: 'INVESTIGATE',
  knockouts: [],
  evidence: RESEARCH_GATES.map((gate, i) => evidence(`E${i + 1}`, gate)),
  open_questions: ['Cotação do fornecedor: dono'],
  ...over,
});

const report = (over: Record<string, unknown> = {}): Record<string, unknown> => ({
  contract_version: RESEARCH_CONTRACT_VERSION,
  session: {
    market: 'US',
    niches: ['home', 'beauty'],
    routes_run: ['route_1', 'route_3'],
    tools_failed: [],
    credits_before: 1000,
    credits_after: 996,
    suspicious_content: [],
    read_first: 'Rodei 2 rotas; 1 candidato para investigar.',
  },
  dossiers: [dossier()],
  discarded: [
    {
      pool_ref: 'C02',
      product_name: 'Satin curler set',
      rule: 'price_outside_band',
      reason: 'Concorrentes vendem a cerca de 12 dólares.',
    },
  ],
  ...over,
});

describe('ResearchDossier', () => {
  it('aceita um dossiê completo, com dinheiro em centavos inteiros', () => {
    expect(ResearchDossier.safeParse(dossier()).success).toBe(true);
    expect(ResearchReport.safeParse(report()).success).toBe(true);
  });

  it('recusa dinheiro decimal, negativo ou com os nomes em dólar do pacote (INV-010)', () => {
    const base = dossier();
    const economics = base.economics as Record<string, unknown>;
    for (const bad of [49.9, -1, '4900']) {
      expect(
        ResearchDossier.safeParse({
          ...base,
          economics: { ...economics, competitor_price_cents: bad },
        }).success,
        String(bad),
      ).toBe(false);
    }
    expect(
      ResearchDossier.safeParse({ ...base, economics: { ...economics, price_usd: 49 } }).success,
    ).toBe(false);
    expect(
      ResearchDossier.safeParse({
        ...base,
        economics: { ...economics, bundle: { name: 'Kit', price_cents: 48.5 } },
      }).success,
    ).toBe(false);
  });

  it('toda linha de evidência tem ferramenta, URL http(s), data e confiança (conferência automática do pacote)', () => {
    const row = evidence('E1', 'demand');
    for (const field of ['source_tool', 'source_url', 'fetched_at', 'confidence'] as const) {
      const rest: Record<string, unknown> = { ...row };
      delete rest[field];
      expect(ResearchDossier.safeParse(dossier({ evidence: [rest] })).success, field).toBe(false);
    }
    for (const url of ['javascript:alert(1)', 'ftp://x.example/a', 'sem url', '']) {
      expect(
        ResearchDossier.safeParse(dossier({ evidence: [{ ...row, source_url: url }] })).success,
        url,
      ).toBe(false);
    }
    expect(
      ResearchDossier.safeParse(dossier({ evidence: [{ ...row, fetched_at: '10/11/2026' }] }))
        .success,
    ).toBe(false);
    expect(
      ResearchDossier.safeParse(dossier({ evidence: [{ ...row, confidence: 'certain' }] })).success,
    ).toBe(false);
    expect(ResearchDossier.safeParse(dossier({ evidence: [] })).success).toBe(false);
  });

  it('exatamente 3 hipóteses de lacuna, cada uma com pessoa, momento e evidência', () => {
    const three = dossier().gap_hypotheses as Record<string, unknown>[];
    expect(ResearchDossier.safeParse(dossier({ gap_hypotheses: three.slice(0, 2) })).success).toBe(
      false,
    );
    expect(
      ResearchDossier.safeParse(dossier({ gap_hypotheses: [...three, three[0]] })).success,
    ).toBe(false);
    const noPerson: Record<string, unknown> = { ...three[0] };
    delete noPerson.person;
    expect(
      ResearchDossier.safeParse(dossier({ gap_hypotheses: [noPerson, three[1], three[2]] }))
        .success,
    ).toBe(false);
  });

  it('frase de cliente: menos de 15 palavras e com a URL de origem', () => {
    const problem = dossier().problem as Record<string, unknown>;
    const withPhrase = (phrase: string, source_url = 'https://x.example/r') =>
      ResearchDossier.safeParse(
        dossier({ problem: { ...problem, customer_words: [{ phrase, source_url }] } }),
      ).success;
    expect(withPhrase(Array.from({ length: 14 }, () => 'word').join(' '))).toBe(true);
    expect(withPhrase(Array.from({ length: 15 }, () => 'word').join(' '))).toBe(false);
    expect(withPhrase('short phrase', 'not a url')).toBe(false);
    expect(
      ResearchDossier.safeParse(dossier({ problem: { ...problem, customer_words: [] } })).success,
    ).toBe(true);
  });

  it('portões de 1 a 5, inteiros; campo desconhecido é recusado', () => {
    const gates = dossier().gates as Record<string, unknown>;
    for (const score of [0, 6, 2.5]) {
      expect(
        ResearchDossier.safeParse(
          dossier({ gates: { ...gates, demand: { score, evidence_ids: ['E1'] } } }),
        ).success,
      ).toBe(false);
    }
    expect(
      ResearchDossier.safeParse(
        dossier({ gates: { ...gates, vibes: { score: 5, evidence_ids: [] } } }),
      ).success,
    ).toBe(false);
    expect(ResearchDossier.safeParse(dossier({ approved: true })).success).toBe(false);
    expect(ResearchDossier.safeParse(dossier({ decision: 'APPROVED' })).success).toBe(false);
    expect(ResearchDossier.safeParse(dossier({ candidate_id: 'RS-1' })).success).toBe(false);
    expect(ResearchDossier.safeParse(dossier({ pool_ref: null })).success).toBe(true);
  });
});

describe('ResearchReport', () => {
  it('é versionado e está no registro de saídas como A11, sem artefato e sem ramificar', () => {
    expect(RESEARCH_CONTRACT_VERSION).toBe('1.0.0');
    expect(ResearchReport.safeParse(report({ contract_version: '0.9.0' })).success).toBe(false);
    expect(AGENT_OUTPUTS.A11.schema).toBe(ResearchReport);
    expect(AGENT_OUTPUTS.A11.artifact).toBeNull();
    expect(AGENT_OUTPUTS.A11.labels).toEqual([]);
  });

  it('corte da triagem: uma das cinco regras e uma linha de motivo', () => {
    const cut = (report().discarded as Record<string, unknown>[])[0] as Record<string, unknown>;
    expect(
      ResearchReport.safeParse(report({ discarded: [{ ...cut, rule: 'felt_wrong' }] })).success,
    ).toBe(false);
    expect(ResearchReport.safeParse(report({ discarded: [{ ...cut, reason: '' }] })).success).toBe(
      false,
    );
  });

  it('problemas de domínio: evidência repetida, portão citando evidência que não existe, candidato repetido', () => {
    const ok = ResearchReport.parse(report());
    expect(researchReportProblems(ok)).toEqual([]);

    const gates = dossier().gates as Record<string, unknown>;
    const ghost = ResearchReport.parse(
      report({
        dossiers: [dossier({ gates: { ...gates, demand: { score: 5, evidence_ids: ['E99'] } } })],
      }),
    );
    expect(researchReportProblems(ghost).join(' ')).toContain('E99');

    const repeated = ResearchReport.parse(
      report({
        dossiers: [dossier({ evidence: [evidence('E1', 'demand'), evidence('E1', 'supplier')] })],
      }),
    );
    expect(researchReportProblems(repeated).join(' ')).toContain('E1 aparece duas vezes');

    const twice = ResearchReport.parse(report({ dossiers: [dossier(), dossier()] }));
    const problems = researchReportProblems(twice).join(' ');
    expect(problems).toContain('RS-2026-11-10-01 aparece duas vezes');
    expect(problems).toContain('C01 aparece duas vezes');

    const sameRef = ResearchReport.parse(
      report({
        discarded: [
          {
            pool_ref: 'C01',
            product_name: 'X',
            rule: 'single_advertiser',
            reason: 'Só um anunciante.',
          },
        ],
      }),
    );
    expect(researchReportProblems(sameRef).join(' ')).toContain('C01 aparece duas vezes');

    const competitors = dossier().competitors as Record<string, unknown>[];
    const band = ResearchReport.parse(
      report({
        dossiers: [
          dossier({
            competitors: [{ ...competitors[0], revenue_band_cents: { min: 900, max: 100 } }],
          }),
        ],
      }),
    );
    expect(researchReportProblems(band).join(' ')).toContain('mínimo maior que o máximo');
  });
});

describe('API da Descoberta: o campo `research` é opcional', () => {
  const candidate = {
    id: '0193b3a0-0000-7000-8000-000000000001',
    source: 'winninghunter',
    sourceUrls: ['https://purepath.example/products/glove'],
    retrievedAt: at,
    title: 'Pet hair glove',
    evidence: {
      ad: {
        platform: 'facebook',
        profile: null,
        creativeKind: 'unknown',
        summary: 'x',
        landingUrl: null,
        daysRunning: 73,
      },
      offer: { text: '', priceCents: 4900 },
      page: {
        hasVideo: false,
        imageCount: 0,
        structure: [],
        triggers: [],
        hasReviews: false,
        reviewCount: null,
        hasUpsell: false,
        hasCrossSell: false,
        copySnapshot: '',
      },
      confidence: 'low',
      limitations: [],
    },
    score: null,
    status: 'needs_data',
    reason: 'Falta o custo unitário.',
    briefArtifactId: null,
    productId: null,
  };
  const research = {
    score: 88,
    decision: 'INVESTIGATE',
    problem: 'O pelo fica preso no tecido.',
    gapHypotheses: [{ person: 'Inquilino', moment: 'Antes da vistoria', evidence: '0 de 9' }],
    knockouts: [],
    openQuestions: ['Cotação do fornecedor: dono'],
  };

  it('aceita sem o campo (lotes antigos), com `null` e com o resumo', () => {
    expect(DiscoveryCandidate.safeParse(candidate).success).toBe(true);
    expect(DiscoveryCandidate.safeParse({ ...candidate, research: null }).success).toBe(true);
    expect(DiscoveryCandidate.safeParse({ ...candidate, research }).success).toBe(true);
  });

  it('recusa decisão fora da lista, nota fora de 0 a 100 e mais de 3 hipóteses', () => {
    expect(DiscoveryResearch.safeParse({ ...research, decision: 'GO' }).success).toBe(false);
    expect(DiscoveryResearch.safeParse({ ...research, score: 101 }).success).toBe(false);
    expect(
      DiscoveryResearch.safeParse({ ...research, score: null, decision: 'STOP' }).success,
    ).toBe(true);
    const h = research.gapHypotheses[0];
    expect(DiscoveryResearch.safeParse({ ...research, gapHypotheses: [h, h, h, h] }).success).toBe(
      false,
    );
  });
});
