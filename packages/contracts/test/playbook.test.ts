/**
 * Forma do playbook (IMPLEMENTATION.md §7.1). O exemplo da Especificação precisa ser válido, e tudo que é fora do
 * contrato (tipo de passo ainda não suportado, agente que não existe, chave mal escrita, evento desconhecido) precisa
 * ser recusado com mensagem clara, porque um playbook inválido impede o boot (T-201).
 */
import { parse } from 'yaml';
import { describe, expect, it } from 'vitest';
import { ENGINE_IDS, FUTURE_STEP_KINDS, Playbook, SUPPORTED_STEP_KINDS } from '../src/playbook';

const SPEC_EXAMPLE = `
id: PLB-SALES-001
version: 1.2.0
subject: product
trigger: { event: product.submitted }
sla_minutes: 60
max_cost_usd: 3.00
steps:
  - key: intel
    kind: agent
    agent: A1
    stage: INTELLIGENCE
    output: intel_brief
    on: { invalid_output: retry_once, budget_exceeded: block, error: retry }
  - key: research
    kind: agent
    agent: A2
    stage: RESEARCH
    needs: [intel]
    output: evidence_pack
  - key: copy
    kind: agent
    agent: A3
    stage: COPY
    needs: [intel, research]
    output: copy
  - key: page
    kind: agent
    agent: A4
    stage: PAGE_BUILD
    needs: [copy]
    output: html
  - key: audit
    kind: agent
    agent: A5
    stage: AUDIT
    needs: [page, intel]
    branches:
      PASS: publish
      REWORK: { goto: copy, max: 2, then: block }
      BLOCK: block
  - key: publish
    kind: proposal
    action: shopify.publish_page
    stage: STAGED
    wait: approval_or_allow
    on_executed: { stage: PUBLISHED, emit: page.published }
  - key: block
    kind: terminal
    stage: BLOCKED
    notify: operator
`;

const load = (mutate?: (doc: Record<string, unknown>) => void) => {
  const doc = parse(SPEC_EXAMPLE) as Record<string, unknown>;
  mutate?.(doc);
  return Playbook.safeParse(doc);
};
const steps = (doc: Record<string, unknown>) => doc.steps as Record<string, unknown>[];

describe('playbook (§7.1)', () => {
  it('o exemplo da Especificação é válido', () => {
    const result = load();
    expect(result.success).toBe(true);
    if (!result.success) return;
    expect(result.data.steps.map((s) => s.key)).toEqual([
      'intel',
      'research',
      'copy',
      'page',
      'audit',
      'publish',
      'block',
    ]);
    const audit = result.data.steps.find((s) => s.key === 'audit');
    expect(audit?.kind === 'agent' && audit.branches?.REWORK).toEqual({
      goto: 'copy',
      max: 2,
      then: 'block',
    });
  });

  it('recusa passo de tipo que o orquestrador ainda não executa, dizendo quais existem', () => {
    const result = load((d) => {
      steps(d)[0] = { key: 'media', kind: 'wait_event', event: 'page.published' };
    });
    expect(result.success).toBe(false);
    expect([...SUPPORTED_STEP_KINDS]).toEqual(['agent', 'proposal', 'engine', 'terminal']);
    expect([...FUTURE_STEP_KINDS]).toEqual(['wait_event', 'fanout']);
  });

  it('a lista fechada de motores traz a porta dos concorrentes, os ativos da página, o cartão da rodada, a produção, a revisão e a proposta do rascunho de anúncios (ADR-041, ADR-043, ADR-044, ADR-046, ADR-047)', () => {
    expect([...ENGINE_IDS]).toEqual([
      'research.approve_competitors',
      'page.produce_assets',
      'page.approve_assets',
      'creatives.approve_round',
      'creatives.produce',
      'creatives.review',
      'ads.propose_test',
    ]);
  });

  it('o passo `engine` escolhe um motor da lista fechada (M5): motor inventado não existe', () => {
    const ok = load((d) => {
      steps(d)[0] = {
        key: 'produce',
        kind: 'engine',
        engine: 'creatives.produce',
        stage: 'CREATIVES',
      };
    });
    expect(ok.success).toBe(true);
    const bad = load((d) => {
      steps(d)[0] = {
        key: 'produce',
        kind: 'engine',
        engine: 'creatives.invented',
        stage: 'CREATIVES',
      };
    });
    expect(bad.success).toBe(false);
    const noEngine = load((d) => {
      steps(d)[0] = { key: 'produce', kind: 'engine', stage: 'CREATIVES' };
    });
    expect(noEngine.success).toBe(false);
  });

  it.each([
    [
      'agente que não existe',
      (d: Record<string, unknown>) => (steps(d)[0] = { ...steps(d)[0], agent: 'A11' }),
    ],
    [
      'estágio que não existe',
      (d: Record<string, unknown>) => (steps(d)[0] = { ...steps(d)[0], stage: 'THINKING' }),
    ],
    [
      'chave de passo com maiúscula',
      (d: Record<string, unknown>) => (steps(d)[0] = { ...steps(d)[0], key: 'Intel' }),
    ],
    [
      'campo desconhecido no passo',
      (d: Record<string, unknown>) => (steps(d)[0] = { ...steps(d)[0], retries: 3 }),
    ],
    [
      'evento de gatilho desconhecido',
      (d: Record<string, unknown>) => (d.trigger = { event: 'product.exploded' }),
    ],
    ['id fora do padrão', (d: Record<string, unknown>) => (d.id = 'sales-1')],
    ['versão sem major.minor.patch', (d: Record<string, unknown>) => (d.version = '1.2')],
    ['teto de custo zero', (d: Record<string, unknown>) => (d.max_cost_usd = 0)],
    ['playbook sem passos', (d: Record<string, unknown>) => (d.steps = [])],
    [
      'goto sem max',
      (d: Record<string, unknown>) =>
        (steps(d)[4] = { ...steps(d)[4], branches: { REWORK: { goto: 'copy', then: 'block' } } }),
    ],
    [
      'veredicto desconhecido em branches',
      (d: Record<string, unknown>) =>
        (steps(d)[4] = { ...steps(d)[4], branches: { MAYBE: 'publish' } }),
    ],
    [
      'espera que não existe',
      (d: Record<string, unknown>) => (steps(d)[5] = { ...steps(d)[5], wait: 'forever' }),
    ],
  ])('recusa %s', (_name, mutate) => {
    expect(load(mutate).success).toBe(false);
  });
});
