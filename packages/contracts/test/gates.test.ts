/**
 * A precedência dos portões (M5a, ADR-044 §3; D-07; INV-011): conformidade `red` → `NEEDS_DATA` → nota/decisão, e a nota alta
 * nunca pula a trava. Um produto em `NEEDS_DATA` ou com trava `red` nunca avança à porta seguinte.
 */
import { describe, expect, it } from 'vitest';
import { GATE_OUTCOMES, gatePrecedence, type GateInput, type ProductDecision } from '../src/agents';

const flag = (severity: 'green' | 'amber' | 'red', name: string) => ({
  flag: name,
  severity,
  evidence: 'x',
});
const owner = {
  field: 'unit_cost',
  reason: 'o custo que só você dá',
  who: 'owner_decision_required' as const,
};
const external = {
  field: 'dimensions',
  reason: 'a fonte não trouxe',
  who: 'external_source' as const,
};

const gate = (over: Partial<GateInput> & { decision: ProductDecision }): GateInput => ({
  compliance_flags: [],
  missing_data: [],
  ...over,
});

describe('a ordem: conformidade red → NEEDS_DATA → nota/decisão', () => {
  it('uma trava red vence tudo, por mais alta que seja a nota (TEST não avança)', () => {
    const v = gatePrecedence(
      gate({ decision: 'TEST', compliance_flags: [flag('red', 'surveillance_positioning')] }),
    );
    expect(v.outcome).toBe('blocked_compliance');
    expect(v.advances).toBe(false);
    expect(v.reason).toContain('surveillance_positioning');
  });

  it('red vence até sobre NEEDS_DATA e sobre um dado que só o dono dá', () => {
    const v = gatePrecedence(
      gate({
        decision: 'NEEDS_DATA',
        compliance_flags: [flag('amber', 'a'), flag('red', 'third_party_trademark')],
        missing_data: [owner],
      }),
    );
    expect(v.outcome).toBe('blocked_compliance');
  });

  it('sem red, NEEDS_DATA vem antes da nota (não avança)', () => {
    const v = gatePrecedence(gate({ decision: 'NEEDS_DATA', missing_data: [external] }));
    expect(v.outcome).toBe('needs_data');
    expect(v.advances).toBe(false);
    expect(v.reason).toContain('dimensions');
  });

  it('um dado que só o dono dá força needs_data mesmo se a decisão não for NEEDS_DATA (defesa)', () => {
    const v = gatePrecedence(gate({ decision: 'TEST', missing_data: [owner] }));
    expect(v.outcome).toBe('needs_data');
    expect(v.reason).toContain('Falta você');
    expect(v.reason).toContain('unit_cost');
  });
});

describe('a camada da nota/decisão (sem trava e sem falta de dado)', () => {
  it('só TEST avança à porta 1', () => {
    const v = gatePrecedence(gate({ decision: 'TEST' }));
    expect(v).toMatchObject({ outcome: 'proceed', advances: true });
  });

  it.each([
    ['KIT_ONLY', 'kit_only'],
    ['ASK_OWNER', 'ask_owner'],
    ['REJECT', 'rejected'],
  ] as const)('%s é terminal/espera, não avança', (decision, outcome) => {
    const v = gatePrecedence(gate({ decision }));
    expect(v.outcome).toBe(outcome);
    expect(v.advances).toBe(false);
  });

  it('flags amber não bloqueiam por si: um TEST com amber ainda avança', () => {
    const v = gatePrecedence(gate({ decision: 'TEST', compliance_flags: [flag('amber', 'a')] }));
    expect(v).toMatchObject({ outcome: 'proceed', advances: true });
  });
});

describe('o contrato do veredito', () => {
  it('todo desfecho é um dos conhecidos, e só proceed avança', () => {
    const decisions: ProductDecision[] = ['TEST', 'KIT_ONLY', 'ASK_OWNER', 'NEEDS_DATA', 'REJECT'];
    for (const decision of decisions) {
      const v = gatePrecedence(gate({ decision }));
      expect(GATE_OUTCOMES).toContain(v.outcome);
      expect(v.advances).toBe(v.outcome === 'proceed');
      expect(v.reason.length).toBeGreaterThan(0);
    }
  });
});
