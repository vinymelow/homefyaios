/**
 * G-205: a ficha do Auditor (A5) cita os ids de regra que o CÓDIGO usa. O runtime junta os achados do modelo com os do código pela chave
 * `rule_id|location|quote` (`audit/merge.ts`): um id inventado para o mesmo achado duplicaria o problema no cartão do dono. Este teste
 * prende a lista da ficha ao léxico, para uma regra nova no código não ficar fora do texto do agente.
 */
import { AUDIT_CHECKS, BLOCKING_CHECKS } from '@homefy/contracts/agents';
import { describe, expect, it } from 'vitest';
import { BRAND_RULE, FIXED_RULES } from '../../src/audit/lexicon';
import { loadAgentDefinitions, loadSkill } from '../../src/agents/definitions';

const body = (): string => loadAgentDefinitions().get('A5')?.body ?? '';

describe('ficha do Auditor (G-205)', () => {
  it('todo id de regra do léxico está na ficha', () => {
    const text = body();
    const healthWords = /C5-<word> \(([^)]*)\)/.exec(text)?.[1]?.split(/[\s,]+/) ?? [];
    for (const rule of [...FIXED_RULES, BRAND_RULE]) {
      if (rule.id.startsWith('C5-')) expect(healthWords, rule.id).toContain(rule.id.slice(3));
      else expect(text, rule.id).toContain(rule.id);
    }
    // Os ids que o código escreve fora do léxico (auditor.ts, brief.ts, hits.ts).
    for (const id of [
      'C1-claim',
      'C1-number',
      'C1-spec',
      'C1-fact',
      'C2-guarantee',
      'C2-returns',
      'C2-offer',
      'C4-missing',
      'C8-experience',
      'C8-experience-creator',
      'C8-disclosure',
    ]) {
      expect(text, id).toContain(id);
    }
  });

  it('a regra do veredicto da ficha cita exatamente as verificações que o contrato faz bloquear', () => {
    const rules = /<verdict_rules>([\s\S]*?)<\/verdict_rules>/.exec(body())?.[1] ?? '';
    const line = /BLOCK if any issue is in ([^;]*);/.exec(rules)?.[1] ?? '';
    const cited = AUDIT_CHECKS.filter((c) => new RegExp(`\\b${c}\\b`).test(line));
    expect(cited).toEqual([...BLOCKING_CHECKS]);
  });

  it('nenhuma skill do Auditor manda REWORK para uma verificação que o contrato faz bloquear', () => {
    for (const [skill, check] of [
      ['urgency-truth-check', 'C3'],
      ['delivery-promise-check', 'C4'],
      ['claims-compliance-beauty', 'C5'],
      ['ip-terms-check', 'C7'],
    ] as const) {
      const text = loadSkill(skill);
      expect(text, skill).toMatch(new RegExp(`[Ee]very ${check}\\s+issue\\s+blocks`));
      expect(text, skill).not.toMatch(/=\s*REWORK|\(REWORK\)|OK, REWORK/);
    }
  });
});
