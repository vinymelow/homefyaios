/**
 * judgeExecution() (T-301, IMPLEMENTATION.md §10.1, ADR-036 ponto 4, G-64): a reavaliação no instante da EXECUÇÃO. Compara o que
 * valia quando a proposta foi liberada com o que vale agora, antes de qualquer escrita.
 *
 *   INV-002  o executor reavalia a política no instante da execução: a decisão velha não executa nada sozinha;
 *   INV-011  o padrão seguro é parar: na dúvida (condição nova falhando, negativa), não executa.
 */
import { describe, expect, it } from 'vitest';
import {
  judgeExecution,
  STALE_APPROVAL_RULE,
  STALE_RELEASE_RULE,
  type Decision,
  type FailedCondition,
} from '../src';

const failed = (fact: string, observed: FailedCondition['observed'] = false): FailedCondition => ({
  fact,
  op: 'eq',
  expected: true,
  observed,
});

const decision = (over: Partial<Decision> = {}): Decision => ({
  decision: 'ALLOW',
  ruleIds: ['POL-PAGE-002'],
  reason: 'Liberada pela regra POL-PAGE-002.',
  facts: {},
  ...over,
});

describe('proposta liberada pela política (allowed)', () => {
  it('continua ALLOW: executa', () => {
    expect(judgeExecution('allowed', decision(), decision())).toEqual({
      valid: true,
      ruleIds: ['POL-PAGE-002'],
      reason: '',
      newlyFailed: [],
    });
  });

  it('agora a política NEGA (kill switch, proibição, teto): não executa, com a frase do motor', () => {
    const j = judgeExecution(
      'allowed',
      decision(),
      decision({
        decision: 'DENY',
        ruleIds: ['KILL-3'],
        reason: 'O kill switch está no nível 3 (congelado): nada acontece.',
      }),
    );
    expect(j.valid).toBe(false);
    expect(j.ruleIds).toEqual(['KILL-3']);
    expect(j.reason).toContain('Execução recusada');
    expect(j.reason).toContain('nível 3');
    expect(j.newlyFailed).toEqual([]);
  });

  it('agora a política EXIGE APROVAÇÃO por causa de condições: não executa, e diz quais deixaram de valer', () => {
    const j = judgeExecution(
      'allowed',
      decision(),
      decision({
        decision: 'REQUIRE_APPROVAL',
        ruleIds: ['POL-PAGE-002'],
        failed: [failed('product.page_matches_shopify'), failed('audit.claims_ok')],
      }),
    );
    expect(j.valid).toBe(false);
    expect(j.ruleIds).toEqual([STALE_RELEASE_RULE, 'POL-PAGE-002']);
    expect(j.reason).toContain('passou a exigir aprovação');
    expect(j.reason).toContain('Condições que deixaram de valer');
    expect(j.newlyFailed.map((c) => c.fact)).toEqual([
      'product.page_matches_shopify',
      'audit.claims_ok',
    ]);
  });

  it('agora a política EXIGE APROVAÇÃO sem condição falha (o nível de autonomia caiu): não executa, com a frase do motor', () => {
    const j = judgeExecution(
      'allowed',
      decision(),
      decision({
        decision: 'REQUIRE_APPROVAL',
        reason:
          'Esta ação está no nível 0 de autonomia e só é liberada sozinha a partir do nível 2.',
      }),
    );
    expect(j.valid).toBe(false);
    expect(j.ruleIds).toEqual([STALE_RELEASE_RULE, 'POL-PAGE-002']);
    expect(j.reason).toContain('nível 0 de autonomia');
    expect(j.newlyFailed).toEqual([]);
  });
});

describe('proposta aprovada pelo dono (approved): vale a regra da aprovação', () => {
  const asked = decision({
    decision: 'REQUIRE_APPROVAL',
    ruleIds: ['POL-PAGE-001'],
    failed: [failed('product.page_matches_shopify')],
  });

  it('ainda exige aprovação e nada novo falha: a aprovação dele vale', () => {
    const j = judgeExecution(
      'approved',
      asked,
      decision({
        decision: 'REQUIRE_APPROVAL',
        ruleIds: ['POL-PAGE-001'],
        failed: [failed('product.page_matches_shopify')],
      }),
    );
    expect(j).toEqual({ valid: true, ruleIds: ['POL-PAGE-001'], reason: '', newlyFailed: [] });
  });

  it('liberada agora: vale', () => {
    expect(judgeExecution('approved', asked, decision()).valid).toBe(true);
  });

  it('uma condição NOVA passou a falhar depois de o dono ver o cartão: não executa', () => {
    const j = judgeExecution(
      'approved',
      asked,
      decision({
        decision: 'REQUIRE_APPROVAL',
        ruleIds: ['POL-PAGE-001'],
        failed: [failed('product.page_matches_shopify'), failed('audit.html_valid')],
      }),
    );
    expect(j.valid).toBe(false);
    expect(j.ruleIds).toEqual([STALE_APPROVAL_RULE, 'POL-PAGE-001']);
    expect(j.newlyFailed.map((c) => c.fact)).toEqual(['audit.html_valid']);
  });

  it('negada agora: não executa, ainda que o dono tenha aprovado', () => {
    const j = judgeExecution(
      'approved',
      asked,
      decision({ decision: 'DENY', ruleIds: ['KILL-3'], reason: 'O kill switch está no nível 3.' }),
    );
    expect(j).toMatchObject({ valid: false, ruleIds: ['KILL-3'] });
  });
});
