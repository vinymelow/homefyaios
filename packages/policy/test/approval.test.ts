/**
 * judgeApproval() (T-212, IMPLEMENTATION.md §9.4): a reavaliação no instante da aprovação. Compara a decisão que o dono viu no
 * cartão com a de agora. Negada agora: anula. Liberada agora: vale. Ainda exige aprovação: vale, a menos que uma condição
 * NOVA tenha passado a falhar (número velho que ele não viu).
 *
 *   INV-002  o executor só age sobre decisão que vale NO INSTANTE da execução: uma aprovação sobre números velhos é anulada;
 *   INV-011  o padrão seguro é parar: na dúvida (condição nova falhando, negativa), a aprovação não vale.
 */
import { describe, expect, it } from 'vitest';
import { judgeApproval, STALE_APPROVAL_RULE, type Decision, type FailedCondition } from '../src';

const failed = (fact: string, observed: FailedCondition['observed'] = false): FailedCondition => ({
  fact,
  op: 'eq',
  expected: true,
  observed,
});

const decision = (over: Partial<Decision> = {}): Decision => ({
  decision: 'REQUIRE_APPROVAL',
  ruleIds: ['POL-PAGE-001'],
  reason: '',
  facts: {},
  ...over,
});

describe('negada agora', () => {
  it('anula, com as regras que negaram e a frase do motor', () => {
    const j = judgeApproval(
      decision(),
      decision({
        decision: 'DENY',
        ruleIds: ['LIM-ADS-DAILY'],
        reason: 'O teto ads.daily_spend_cap_cents (50000) seria ultrapassado (51200).',
      }),
    );
    expect(j.valid).toBe(false);
    expect(j.ruleIds).toEqual(['LIM-ADS-DAILY']);
    expect(j.reason).toContain('Aprovação anulada');
    expect(j.reason).toContain('seria ultrapassado (51200)');
    expect(j.newlyFailed).toEqual([]);
  });

  it('o kill switch também anula', () => {
    const j = judgeApproval(
      decision(),
      decision({ decision: 'DENY', ruleIds: ['KILL-3'], reason: 'O kill switch está no nível 3.' }),
    );
    expect(j).toMatchObject({ valid: false, ruleIds: ['KILL-3'] });
  });
});

describe('liberada agora', () => {
  it('vale (as condições passaram a valer: a autonomia subiu ou o dado foi corrigido)', () => {
    const j = judgeApproval(
      decision({ failed: [failed('audit.claims_ok')] }),
      decision({ decision: 'ALLOW', ruleIds: ['POL-PAGE-001'] }),
    );
    expect(j).toEqual({ valid: true, ruleIds: ['POL-PAGE-001'], reason: '', newlyFailed: [] });
  });
});

describe('ainda exige aprovação', () => {
  it('sem falhas novas, vale: a aprovação do dono é a que faltava', () => {
    const j = judgeApproval(decision(), decision());
    expect(j.valid).toBe(true);
    expect(j.reason).toBe('');
  });

  it('a falha que o dono já tinha visto não anula', () => {
    const seen = failed('audit.legal_review_suggested', true);
    const j = judgeApproval(decision({ failed: [seen] }), decision({ failed: [seen] }));
    expect(j.valid).toBe(true);
  });

  it('a mesma condição com outro valor observado continua sendo a que ele viu', () => {
    const j = judgeApproval(
      decision({ failed: [failed('audit.issue_count', 1)] }),
      decision({ failed: [failed('audit.issue_count', 3)] }),
    );
    expect(j.valid).toBe(true);
  });

  it('uma falha nova anula, diz qual e acrescenta APPROVAL-STALE antes das regras da decisão', () => {
    const j = judgeApproval(
      decision({ failed: [failed('audit.legal_review_suggested', true)] }),
      decision({
        failed: [failed('audit.legal_review_suggested', true), failed('audit.html_valid')],
      }),
    );
    expect(j.valid).toBe(false);
    expect(j.ruleIds).toEqual([STALE_APPROVAL_RULE, 'POL-PAGE-001']);
    expect(j.newlyFailed.map((c) => c.fact)).toEqual(['audit.html_valid']);
    expect(j.reason).toContain('uma condição deixou de valer');
    expect(j.reason).toContain('audit.html_valid = true (observado: false)');
  });

  it('várias falhas novas: a frase conta todas', () => {
    const j = judgeApproval(
      decision(),
      decision({ failed: [failed('audit.html_valid'), failed('audit.claims_ok')] }),
    );
    expect(j.valid).toBe(false);
    expect(j.newlyFailed).toHaveLength(2);
    expect(j.reason).toContain('2 condições deixaram de valer');
  });

  it('o mesmo fato com outro operador é outra condição', () => {
    const j = judgeApproval(
      decision({ failed: [{ fact: 'audit.issue_count', op: 'eq', expected: 0, observed: 1 }] }),
      decision({ failed: [{ fact: 'audit.issue_count', op: 'lte', expected: 0, observed: 1 }] }),
    );
    expect(j.valid).toBe(false);
    expect(j.newlyFailed[0]?.op).toBe('lte');
  });

  it('sem regra (DEFAULT) e sem lista de falhas, vale', () => {
    const j = judgeApproval(decision({ ruleIds: ['DEFAULT'] }), decision({ ruleIds: ['DEFAULT'] }));
    expect(j).toEqual({ valid: true, ruleIds: ['DEFAULT'], reason: '', newlyFailed: [] });
  });
});

describe('propriedades', () => {
  it('é pura: não altera as decisões recebidas', () => {
    const a = decision({ failed: [failed('x.y')] });
    const b = decision({ failed: [failed('x.y'), failed('z.w')] });
    const freeze = (o: object): void => {
      Object.freeze(o);
      for (const v of Object.values(o)) if (typeof v === 'object' && v !== null) freeze(v);
    };
    freeze(a);
    freeze(b);
    expect(judgeApproval(a, b)).toEqual(judgeApproval(a, b));
  });
});
