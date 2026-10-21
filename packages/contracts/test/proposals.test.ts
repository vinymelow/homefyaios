/**
 * Contrato de proposta (IMPLEMENTATION.md §5.4, §10.1): ação sem contrato não vira proposta, e alvo e payload são estritos.
 */
import { describe, expect, it } from 'vitest';
import {
  APPROVAL_ONLY_ACTIONS,
  PROPOSAL_ACTION_TYPES,
  PROPOSAL_CONTRACTS,
  PROPOSAL_EXECUTIONS,
  isApprovalOnlyAction,
  isProposalAction,
  parseProposalParts,
} from '../src/proposals';

const PRODUCT = '0197a5c0-0000-7000-8000-0000000000b1';
const ARTIFACT = '0197a5c0-0000-7000-8000-0000000000b2';

describe('shopify.publish_page', () => {
  const ok = {
    target: { type: 'product', productId: PRODUCT, shopifyGid: 'gid://shopify/Product/9001' },
    payload: { productId: PRODUCT, htmlArtifactId: ARTIFACT },
  };

  it('aceita alvo e payload válidos (produto novo ainda sem GID também)', () => {
    expect(parseProposalParts('shopify.publish_page', ok)).toEqual(ok);
    const fresh = { ...ok, target: { ...ok.target, shopifyGid: null } };
    expect(parseProposalParts('shopify.publish_page', fresh).target.shopifyGid).toBeNull();
  });

  it('é estrito: campo extra, GID de outro recurso e id que não é UUID são recusados', () => {
    expect(() =>
      parseProposalParts('shopify.publish_page', {
        ...ok,
        payload: { ...ok.payload, html: '<p>' },
      }),
    ).toThrow();
    expect(() =>
      parseProposalParts('shopify.publish_page', {
        ...ok,
        target: { ...ok.target, shopifyGid: 'gid://shopify/Order/1' },
      }),
    ).toThrow();
    expect(() =>
      parseProposalParts('shopify.publish_page', {
        ...ok,
        payload: { ...ok.payload, htmlArtifactId: 'abc' },
      }),
    ).toThrow();
  });
});

describe('shopify.update_description (produto em rascunho)', () => {
  it('tem o mesmo alvo e o mesmo payload da publicação', () => {
    expect(PROPOSAL_CONTRACTS['shopify.update_description'].target).toBe(
      PROPOSAL_CONTRACTS['shopify.publish_page'].target,
    );
    const ok = {
      target: { type: 'product', productId: PRODUCT, shopifyGid: 'gid://shopify/Product/9001' },
      payload: { productId: PRODUCT, htmlArtifactId: ARTIFACT },
    };
    expect(parseProposalParts('shopify.update_description', ok)).toEqual(ok);
  });
});

describe('shopify.revert_page (G-65)', () => {
  const ACTION = '0197a5c0-0000-7000-8000-0000000000b3';
  const ok = {
    target: { type: 'product', productId: PRODUCT, shopifyGid: 'gid://shopify/Product/9001' },
    payload: { actionId: ACTION, force: false },
  };

  it('aceita alvo e payload válidos', () => {
    expect(parseProposalParts('shopify.revert_page', ok)).toEqual(ok);
    expect(
      parseProposalParts('shopify.revert_page', {
        ...ok,
        payload: { actionId: ACTION, force: true },
      }).payload.force,
    ).toBe(true);
  });

  it('exige um produto que já está na loja (GID nulo não se reverte) e o `force` explícito', () => {
    expect(() =>
      parseProposalParts('shopify.revert_page', {
        ...ok,
        target: { ...ok.target, shopifyGid: null },
      }),
    ).toThrow();
    expect(() =>
      parseProposalParts('shopify.revert_page', { ...ok, payload: { actionId: ACTION } }),
    ).toThrow();
  });

  it('é estrito: campo extra e id que não é UUID são recusados', () => {
    expect(() =>
      parseProposalParts('shopify.revert_page', {
        ...ok,
        payload: { ...ok.payload, snapshotId: ARTIFACT },
      }),
    ).toThrow();
    expect(() =>
      parseProposalParts('shopify.revert_page', {
        ...ok,
        payload: { actionId: 'abc', force: false },
      }),
    ).toThrow();
  });
});

describe('registro de ações', () => {
  it('só ação com contrato é reconhecida', () => {
    expect(PROPOSAL_ACTION_TYPES).toEqual(Object.keys(PROPOSAL_CONTRACTS));
    expect(isProposalAction('shopify.publish_page')).toBe(true);
    expect(isProposalAction('shopify.update_description')).toBe(true);
    expect(isProposalAction('shopify.revert_page')).toBe(true);
    expect(isProposalAction('ads.activate')).toBe(false);
    expect(isProposalAction('toString')).toBe(false); // propriedades herdadas não valem
  });

  it('o risco de partida de cada ação é um risco válido', () => {
    for (const contract of Object.values(PROPOSAL_CONTRACTS)) {
      expect(['low', 'medium', 'high']).toContain(contract.risk);
    }
  });

  it('todo tipo de ação diz como se cumpre: um executor escreve no mundo, ou a própria aprovação é o efeito (ADR-043)', () => {
    for (const contract of Object.values(PROPOSAL_CONTRACTS)) {
      expect(PROPOSAL_EXECUTIONS).toContain(contract.execution);
    }
    // só a rodada de criativos e a lista de concorrentes são cumpridas pela aprovação; toda ação que escreve na loja ou gasta vídeo tem executor
    expect([...APPROVAL_ONLY_ACTIONS].sort()).toEqual([
      'creatives.approve_round',
      'page.approve_assets',
      'research.approve_competitors',
    ]);
    expect(isApprovalOnlyAction('page.approve_assets')).toBe(true);
    expect(isApprovalOnlyAction('research.approve_competitors')).toBe(true);
    expect(isApprovalOnlyAction('creatives.approve_round')).toBe(true);
    for (const action of [
      'shopify.publish_page',
      'shopify.revert_page',
      'video.generate',
      'image.generate',
    ]) {
      expect(isApprovalOnlyAction(action), action).toBe(false);
    }
    expect(isApprovalOnlyAction('toString')).toBe(false);
  });
});

describe('research.approve_competitors (a porta dos concorrentes, D-20, ADR-044 §5)', () => {
  const ok = {
    target: { type: 'product', productId: PRODUCT },
    payload: {
      candidatesArtifactId: '0197a5c0-0000-7000-8000-0000000000b4',
      urls: ['https://rival-one.example/p/x', 'https://rival-two.example/p/y'],
    },
  };

  it('aceita o alvo e o payload; é cumprida pela própria aprovação e de risco baixo', () => {
    expect(parseProposalParts('research.approve_competitors', ok)).toEqual(ok);
    expect(PROPOSAL_CONTRACTS['research.approve_competitors']).toMatchObject({
      risk: 'low',
      execution: 'approval',
    });
  });

  it('recusa campo a mais, lista vazia e mais de 8 concorrentes', () => {
    expect(() =>
      parseProposalParts('research.approve_competitors', {
        ...ok,
        payload: { ...ok.payload, extra: 1 },
      }),
    ).toThrow();
    expect(() =>
      parseProposalParts('research.approve_competitors', {
        ...ok,
        payload: { ...ok.payload, urls: [] },
      }),
    ).toThrow();
    expect(() =>
      parseProposalParts('research.approve_competitors', {
        ...ok,
        payload: {
          ...ok.payload,
          urls: Array.from({ length: 9 }, (_, i) => `https://r${i}.example/`),
        },
      }),
    ).toThrow();
  });
});

describe('creatives.approve_round (a porta 4 da D-10, ADR-043)', () => {
  const BRIEF = '0197a5c0-0000-7000-8000-0000000000b3';
  const ok = {
    target: { type: 'product', productId: PRODUCT },
    payload: {
      briefArtifactId: BRIEF,
      concepts: 5,
      hooksPerConcept: 3,
      videos: 15,
      providers: ['fake'],
      worstCaseUsdMicros: 12_600_000,
      worstCaseCents: 1260,
    },
  };

  it('tem contrato, risco baixo (o risco é o dinheiro, medido vídeo a vídeo) e a aprovação é o efeito', () => {
    expect(PROPOSAL_CONTRACTS['creatives.approve_round'].risk).toBe('low');
    expect(PROPOSAL_CONTRACTS['creatives.approve_round'].execution).toBe('approval');
    expect(parseProposalParts('creatives.approve_round', ok)).toEqual(ok);
  });

  it('é estrita: dinheiro quebrado ou negativo, provedor desconhecido, rodada sem vídeo e campo a mais são recusados (INV-010)', () => {
    for (const bad of [
      { ...ok, payload: { ...ok.payload, worstCaseUsdMicros: 1.5 } },
      { ...ok, payload: { ...ok.payload, worstCaseUsdMicros: -1 } },
      { ...ok, payload: { ...ok.payload, worstCaseCents: 12.6 } },
      { ...ok, payload: { ...ok.payload, providers: [] } },
      { ...ok, payload: { ...ok.payload, providers: ['sora'] } },
      { ...ok, payload: { ...ok.payload, videos: 0 } },
      { ...ok, payload: { ...ok.payload, briefArtifactId: 'abc' } },
      { ...ok, payload: { ...ok.payload, script: 'o roteiro vai no artefato, não aqui' } },
      { ...ok, target: { type: 'creative', creativeId: PRODUCT, productId: PRODUCT } },
      { ...ok, target: { ...ok.target, shopifyGid: null } },
    ]) {
      expect(
        () => parseProposalParts('creatives.approve_round', bad),
        JSON.stringify(bad),
      ).toThrow();
    }
  });
});
