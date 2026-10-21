/**
 * Contratos da descoberta (M5a, ADR-044 §9; D-04, D-25): o dossiê do candidato é estrito (campo a mais é erro, INV-005), toda a
 * evidência é dado (texto clipado), e o lote e seus candidatos têm a forma que a tela Descoberta e o cartão da porta 1 leem.
 */
import { describe, expect, it } from 'vitest';
import {
  DISCOVERY_CANDIDATE_STATUSES,
  DiscoveryBatch,
  DiscoveryBatchAccepted,
  DiscoveryBatchRequest,
  DiscoveryBatchView,
  DiscoveryCandidate,
  DiscoveryEvidence,
  DiscoverySelectRequest,
  DiscoverySelectResponse,
} from '../src';

const evidence = {
  ad: {
    platform: 'facebook',
    profile: 'https://facebook.com/somebrand',
    creativeKind: 'video',
    summary: 'UGC: a colander dobra e some na gaveta',
    landingUrl: 'https://competitor.example/colander',
    daysRunning: 73,
  },
  offer: { text: 'Leve 2, pague 1', priceCents: 2990 },
  page: {
    hasVideo: true,
    imageCount: 7,
    structure: ['hero', 'benefits', 'how_it_works', 'reviews', 'faq'],
    triggers: ['scarcity', 'social_proof', 'guarantee'],
    hasReviews: true,
    reviewCount: 2140,
    hasUpsell: true,
    hasCrossSell: false,
    copySnapshot: 'Never lose cabinet space again — folds flat to 1 inch.',
  },
  confidence: 'high',
  limitations: ['Não deu para confirmar o fornecedor nem o custo'],
};

const candidate = {
  id: '0197a5c0-0000-7000-8000-0000000000d1',
  source: 'winninghunter',
  sourceUrls: ['https://winninghunter.example/ad/1', 'https://competitor.example/colander'],
  retrievedAt: '2026-10-25T09:00:00.000Z',
  title: 'Collapsible Silicone Colander',
  evidence,
  score: 82,
  status: 'recommended',
  reason: 'Anúncio há 73 dias, página com prova social e garantia; nota 82.',
  briefArtifactId: '0197a5c0-0000-7000-8000-0000000000d2',
  productId: null,
};

const batch = {
  id: '0197a5c0-0000-7000-8000-0000000000b1',
  source: 'winninghunter',
  trigger: 'weekly',
  status: 'closed',
  openedAt: '2026-10-25T07:00:00.000Z',
  closedAt: '2026-10-25T07:12:00.000Z',
  target: 10,
  found: 12,
  recommended: 10,
  shortReason: null,
};

describe('DiscoveryEvidence (o dossiê)', () => {
  it('um dossiê completo passa; campo a mais é erro (estrito)', () => {
    expect(DiscoveryEvidence.parse(evidence)).toEqual(evidence);
    expect(DiscoveryEvidence.safeParse({ ...evidence, extra: 1 }).success).toBe(false);
  });

  it('o criativo só aceita image/video/unknown; a confiança é low/medium/high', () => {
    expect(
      DiscoveryEvidence.safeParse({ ...evidence, ad: { ...evidence.ad, creativeKind: 'gif' } })
        .success,
    ).toBe(false);
    expect(DiscoveryEvidence.safeParse({ ...evidence, confidence: 'certeza' }).success).toBe(false);
  });

  it('preço é inteiro em centavos (INV-010) e pode ser null (nem sempre observado)', () => {
    expect(
      DiscoveryEvidence.safeParse({ ...evidence, offer: { text: 'x', priceCents: 29.9 } }).success,
    ).toBe(false);
    expect(
      DiscoveryEvidence.parse({ ...evidence, offer: { text: 'x', priceCents: null } }).offer
        .priceCents,
    ).toBeNull();
  });
});

describe('DiscoveryCandidate', () => {
  it('um candidato recomendado passa, com o dossiê e a nota', () => {
    expect(DiscoveryCandidate.parse(candidate)).toEqual(candidate);
  });

  it('os status são recommended | needs_data | dismissed', () => {
    expect([...DISCOVERY_CANDIDATE_STATUSES]).toEqual(['recommended', 'needs_data', 'dismissed']);
    for (const status of DISCOVERY_CANDIDATE_STATUSES) {
      expect(DiscoveryCandidate.safeParse({ ...candidate, status }).success).toBe(true);
    }
    expect(DiscoveryCandidate.safeParse({ ...candidate, status: 'approved' }).success).toBe(false);
  });

  it('needs_data sem nota: a nota pode ser null (parou antes de pontuar)', () => {
    const nd = { ...candidate, status: 'needs_data', score: null, briefArtifactId: null };
    expect(DiscoveryCandidate.parse(nd).score).toBeNull();
  });

  it('precisa de ao menos uma URL de origem', () => {
    expect(DiscoveryCandidate.safeParse({ ...candidate, sourceUrls: [] }).success).toBe(false);
  });
});

describe('DiscoveryBatch e as DTOs da rota', () => {
  it('o lote fechado passa; o "lote menor" guarda o motivo', () => {
    expect(DiscoveryBatch.parse(batch)).toEqual(batch);
    expect(
      DiscoveryBatch.parse({ ...batch, recommended: 4, shortReason: 'crédito do plano acabou' })
        .shortReason,
    ).toBe('crédito do plano acabou');
  });

  it('o pedido manual aceita um termo opcional e recusa campo a mais', () => {
    expect(DiscoveryBatchRequest.parse({})).toEqual({});
    expect(DiscoveryBatchRequest.parse({ query: '  colander  ' }).query).toBe('colander');
    expect(DiscoveryBatchRequest.safeParse({ outro: 1 }).success).toBe(false);
  });

  it('a resposta 202 devolve o pedido (e o termo, ou null)', () => {
    const id = '0197a5c0-0000-7000-8000-0000000000e1';
    expect(DiscoveryBatchAccepted.parse({ requestId: id, query: null }).query).toBeNull();
    expect(DiscoveryBatchAccepted.safeParse({ requestId: id, query: 'x', extra: 1 }).success).toBe(
      false,
    );
  });

  it('a visão da tela junta o lote e os candidatos', () => {
    const view = DiscoveryBatchView.parse({ batch, candidates: [candidate] });
    expect(view.candidates).toHaveLength(1);
  });
});

describe('A porta 1: escolher candidatos (G-161)', () => {
  const a = '0197a5c0-0000-7000-8000-0000000000a1';
  const b = '0197a5c0-0000-7000-8000-0000000000a2';

  it('o pedido leva o candidato e o custo em centavos (ou null), de 1 a 10 por vez', () => {
    expect(
      DiscoverySelectRequest.parse({ items: [{ candidateId: a, unitCostCents: 610 }] }).items[0]
        ?.unitCostCents,
    ).toBe(610);
    expect(
      DiscoverySelectRequest.parse({ items: [{ candidateId: a, unitCostCents: null }] }).items,
    ).toHaveLength(1);
    expect(DiscoverySelectRequest.safeParse({ items: [] }).success).toBe(false);
    const many = Array.from({ length: 11 }, (_, i) => ({
      candidateId: `0197a5c0-0000-7000-8000-${String(i).padStart(12, '0')}`,
      unitCostCents: null,
    }));
    expect(DiscoverySelectRequest.safeParse({ items: many }).success).toBe(false);
  });

  it('recusa o mesmo candidato duas vezes, custo em dólar fracionado ou negativo e campo a mais', () => {
    expect(
      DiscoverySelectRequest.safeParse({
        items: [
          { candidateId: a, unitCostCents: null },
          { candidateId: a, unitCostCents: 5 },
        ],
      }).success,
    ).toBe(false);
    for (const unitCostCents of [6.1, -1]) {
      expect(
        DiscoverySelectRequest.safeParse({ items: [{ candidateId: a, unitCostCents }] }).success,
      ).toBe(false);
    }
    expect(
      DiscoverySelectRequest.safeParse({
        items: [{ candidateId: a, unitCostCents: null, extra: 1 }],
      }).success,
    ).toBe(false);
    expect(DiscoverySelectRequest.safeParse({ items: [{ candidateId: b }] }).success).toBe(false);
  });

  it('a resposta traz o produto de cada candidato, e o candidato da tela diz qual produto nasceu dele', () => {
    expect(
      DiscoverySelectResponse.parse({ items: [{ candidateId: a, productId: b, title: 'Produto' }] })
        .items[0]?.productId,
    ).toBe(b);
    expect(DiscoveryCandidate.parse({ ...candidate, productId: b }).productId).toBe(b);
  });
});
