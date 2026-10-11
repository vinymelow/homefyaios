/**
 * Contrato de proposta (IMPLEMENTATION.md §5.4, §10.1): ação sem contrato não vira proposta, e alvo e payload são estritos.
 */
import { describe, expect, it } from 'vitest';
import {
  PROPOSAL_ACTION_TYPES,
  PROPOSAL_CONTRACTS,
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

describe('registro de ações', () => {
  it('só ação com contrato é reconhecida', () => {
    expect(PROPOSAL_ACTION_TYPES).toEqual(Object.keys(PROPOSAL_CONTRACTS));
    expect(isProposalAction('shopify.publish_page')).toBe(true);
    expect(isProposalAction('ads.activate')).toBe(false);
    expect(isProposalAction('toString')).toBe(false); // propriedades herdadas não valem
  });

  it('o risco de partida de cada ação é um risco válido', () => {
    for (const contract of Object.values(PROPOSAL_CONTRACTS)) {
      expect(['low', 'medium', 'high']).toContain(contract.risk);
    }
  });
});
