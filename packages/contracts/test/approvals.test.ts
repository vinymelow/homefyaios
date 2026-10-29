/**
 * O cartão de decisão (`ApprovalCard`) e o resumo da rodada de criativos (`creative_round`, ADR-043): o que o dono lê para aprovar a
 * rodada ANTES de qualquer vídeo. O contrato é estrito e o dinheiro é inteiro em centavos (INV-010).
 */
import { describe, expect, it } from 'vitest';
import { ApprovalDecisionRequest, ApprovalSummary } from '../src/api/approvals';

const BRIEF = '0197a5c0-0000-7000-8000-0000000000b3';

const concept = {
  id: 'c1',
  type: 'new',
  angle: 'Bancada livre - tests: a dor do espaço',
  format: 'Demonstração rápida',
  persona: 'Dona de casa',
  setting: 'Cozinha pequena',
  proofType: 'Antes e depois',
  productionMode: 'PRODUCT_DEMO',
  lengthSeconds: 15,
  hooks: [
    { id: 'h1', type: 'question', line: 'Cansada de bagunça?', visual: 'a pia cheia' },
    { id: 'h2', type: 'bold_statement', line: 'Sua pia nunca mais fica cheia.', visual: 'a pia' },
    { id: 'h3', type: 'visual_surprise', line: '', visual: 'o organizador abrindo' },
  ],
};

const round = {
  kind: 'creative_round',
  briefArtifactId: BRIEF,
  concepts: [concept],
  videos: 3,
  totalSeconds: 45,
  providers: ['fake'],
  worstCaseCents: 252,
  caps: {
    perVideoCents: 600,
    dailyCents: 10_000,
    perProductMicros: 50_000_000,
    spentTodayCents: 0,
  },
  verdict: 'PASS',
  issueCount: 0,
};

describe('ApprovalSummary · creative_round (ADR-043)', () => {
  it('aceita o resumo completo e o que ainda não tem teto ou briefing legível', () => {
    expect(ApprovalSummary.parse(round)).toEqual(round);
    const open = {
      ...round,
      concepts: null,
      caps: { ...round.caps, perVideoCents: null, dailyCents: null, perProductMicros: null },
    };
    expect(ApprovalSummary.parse(open)).toEqual(open);
  });

  it('é estrito: dinheiro quebrado ou negativo, modo de produção ou provedor desconhecido e campo a mais são recusados', () => {
    for (const bad of [
      { ...round, worstCaseCents: 2.52 },
      { ...round, worstCaseCents: -1 },
      { ...round, caps: { ...round.caps, spentTodayCents: 0.5 } },
      { ...round, caps: { ...round.caps, perProductMicros: 1.5 } },
      { ...round, providers: ['sora'] },
      { ...round, verdict: 'MAYBE' },
      { ...round, concepts: [{ ...concept, productionMode: 'TELEVISION' }] },
      { ...round, concepts: [{ ...concept, lengthSeconds: 0 }] },
      { ...round, concepts: [{ ...concept, hooks: [{ id: 'h1' }] }] },
      { ...round, script: 'o roteiro inteiro não viaja no cartão' },
    ]) {
      expect(ApprovalSummary.safeParse(bad).success, JSON.stringify(bad).slice(0, 80)).toBe(false);
    }
  });

  it('o resumo da página e o genérico continuam valendo (o contrato só cresceu)', () => {
    expect(ApprovalSummary.safeParse({ kind: 'generic' }).success).toBe(true);
    expect(
      ApprovalSummary.safeParse({
        kind: 'publish_page',
        htmlArtifactId: BRIEF,
        bytes: 1800,
        sections: ['promise'],
        verdict: 'PASS',
        issueCount: 0,
        assets: [],
      }).success,
    ).toBe(true);
    expect(ApprovalSummary.safeParse({ kind: 'sem_resumo' }).success).toBe(false);
  });

  it('M12 (ADR-054 ponto 6): o cartão de publicar traz as imagens que entram com a página (ou null se não puderam ser lidas); o resumo do resultado terminal é estrito', () => {
    const asset = {
      id: BRIEF,
      slot: 'v1',
      kind: 'image',
      section: 'benefits',
      purpose: 'O produto em uso.',
      alt: 'Escorredor na pia',
      width: 1024,
      height: 1024,
      provenance: 'ai_generated',
      referenceUrl: 'https://supplier.example/img/rack-1.jpg',
      costUsdMicros: 80_000,
    };
    const page = {
      kind: 'publish_page',
      htmlArtifactId: BRIEF,
      bytes: 1800,
      sections: ['promise'],
      verdict: 'PASS',
      issueCount: 0,
    };
    expect(ApprovalSummary.safeParse({ ...page, assets: [asset] }).success).toBe(true);
    expect(ApprovalSummary.safeParse({ ...page, assets: null }).success).toBe(true);
    expect(ApprovalSummary.safeParse(page).success).toBe(false); // sem o campo, o cartão não diz o que entra
    const outcome = {
      kind: 'outcome',
      outcome: 'THIN_FACTS',
      agent: 'A3',
      message: 'Fatos que faltam: dimensões.',
      missing: ['dimensões'],
      department: 'generate_1',
      runId: BRIEF,
    };
    expect(ApprovalSummary.safeParse(outcome).success).toBe(true);
    expect(ApprovalSummary.safeParse({ ...outcome, outcome: 'REJECT' }).success).toBe(false);
    expect(ApprovalSummary.safeParse({ ...outcome, extra: true }).success).toBe(false);
  });
});

describe('ApprovalSummary · competitor_set (a porta dos concorrentes, D-20)', () => {
  const set = {
    kind: 'competitor_set',
    candidatesArtifactId: '0197a5c0-0000-7000-8000-0000000000b4',
    competitors: [
      {
        url: 'https://rival.example/p/x',
        name: 'Rival',
        platform: 'facebook',
        daysRunning: 73,
        adFormat: 'video',
        offer: 'Buy 2, get 1',
      },
      {
        url: 'https://other.example/p/y',
        name: 'Other',
        platform: 'tiktok',
        daysRunning: null,
        adFormat: 'unknown',
        offer: null,
      },
    ],
  };

  it('aceita a lista; `competitors: null` diz que o pacote não pôde ser lido', () => {
    expect(ApprovalSummary.parse(set)).toEqual(set);
    expect(ApprovalSummary.parse({ ...set, competitors: null }).kind).toBe('competitor_set');
  });

  it('é estrito: formato de anúncio inventado e campo a mais são recusados', () => {
    expect(
      ApprovalSummary.safeParse({
        ...set,
        competitors: [{ ...set.competitors[0], adFormat: 'gif' }],
      }).success,
    ).toBe(false);
    expect(ApprovalSummary.safeParse({ ...set, extra: 1 }).success).toBe(false);
  });
});

describe('ApprovalDecisionRequest · selection (os concorrentes marcados)', () => {
  it('é opcional; quando vem, são 1 a 8 números a partir de 1', () => {
    expect(ApprovalDecisionRequest.parse({ decision: 'approve' }).selection).toBeUndefined();
    expect(
      ApprovalDecisionRequest.parse({ decision: 'approve', selection: [1, 3] }).selection,
    ).toEqual([1, 3]);
    for (const bad of [[], [0], [9], [1.5], Array.from({ length: 9 }, (_, i) => i + 1)]) {
      expect(
        ApprovalDecisionRequest.safeParse({ decision: 'approve', selection: bad }).success,
      ).toBe(false);
    }
  });
});

describe('ApprovalSummary · asset_set (a porta dos ativos da página, M5b)', () => {
  const asset = {
    id: '0197a5c0-0000-7000-8000-0000000000c1',
    slot: 'v1',
    kind: 'image',
    section: 'visual_proof',
    purpose: 'O produto em uso.',
    alt: 'Rack on a fridge shelf',
    width: 1024,
    height: 768,
    provenance: 'ai_generated',
    referenceUrl: 'https://supplier.example/img/rack-1.jpg',
    costUsdMicros: 40_000,
  };
  const set = {
    kind: 'asset_set',
    copyArtifactId: '0197a5c0-0000-7000-8000-0000000000b4',
    assets: [
      asset,
      { ...asset, id: '0197a5c0-0000-7000-8000-0000000000c2', slot: 'v2', costUsdMicros: null },
    ],
  };

  it('aceita a lista; `assets: null` diz que os ativos não puderam ser lidos', () => {
    expect(ApprovalSummary.parse(set)).toEqual(set);
    expect(ApprovalSummary.parse({ ...set, assets: null }).kind).toBe('asset_set');
  });

  it('é estrito: tipo e proveniência inventados, custo fracionário e campo a mais são recusados', () => {
    expect(
      ApprovalSummary.safeParse({ ...set, assets: [{ ...asset, kind: 'video' }] }).success,
    ).toBe(false);
    expect(
      ApprovalSummary.safeParse({ ...set, assets: [{ ...asset, provenance: 'stolen' }] }).success,
    ).toBe(false);
    expect(
      ApprovalSummary.safeParse({ ...set, assets: [{ ...asset, costUsdMicros: 0.5 }] }).success,
    ).toBe(false); // INV-010
    expect(ApprovalSummary.safeParse({ ...set, extra: 1 }).success).toBe(false);
  });
});
