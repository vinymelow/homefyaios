/**
 * Os contratos do estúdio de agentes (M11; ADR-049 §6 e §7; IMPLEMENTATION §8.8; T-1108, T-1109): os pedidos da tela Agentes, o "Rodar" de um
 * agente criado, a revisão `enable` (reativar) e a decisão que um agente da tela pede ao dono, sem alvo de executor (INV-001, INV-005).
 */
import { describe, expect, it } from 'vitest';
import { AgentRevision, CustomAgentJob, InstructorJob } from '../src/agents';
import { OwnerDecisionPayload, PROPOSAL_CONTRACTS } from '../src/proposals';
import { StudioAgentId, StudioRequest, StudioRunRequest } from '../src/studio';

const ID = '0197a5c0-0000-7000-8000-0000000000d1';

describe('pedidos da tela Agentes', () => {
  it('o texto do dono: de 3 a 2.000 caracteres, canal conhecido, nada a mais', () => {
    expect(StudioRequest.parse({ text: '  Frases curtas.  ', channel: 'voice' })).toEqual({
      text: 'Frases curtas.',
      channel: 'voice',
    });
    expect(StudioRequest.safeParse({ text: 'x', channel: 'jarvis' }).success).toBe(false);
    expect(StudioRequest.safeParse({ text: 'Mude.', channel: 'email' }).success).toBe(false);
    expect(StudioRequest.safeParse({ text: 'Mude.', channel: 'jarvis', tools: [] }).success).toBe(
      false,
    );
    expect(StudioRunRequest.safeParse({ question: 'ok' }).success).toBe(false);
  });

  it('agente: A0 a A11 do pacote ou U01 a U99 criados pela tela', () => {
    for (const ok of ['A0', 'A10', 'A11', 'U01', 'U99'])
      expect(StudioAgentId.safeParse(ok).success).toBe(true);
    for (const bad of ['A12', 'A20', 'U00', 'U100', 'B1', 'u01']) {
      expect(StudioAgentId.safeParse(bad).success).toBe(false);
    }
  });

  it('o Instrutor recebe "Criar agente" sem agente; o "Rodar" leva a pergunta a um agente da tela', () => {
    expect(
      InstructorJob.parse({
        kind: 'create_request',
        requestId: ID,
        text: 'Um agente que resume as ofertas.',
        channel: 'jarvis',
        correlationId: ID,
      }).kind,
    ).toBe('create_request');
    expect(
      CustomAgentJob.safeParse({
        kind: 'custom_run',
        requestId: ID,
        agent: 'A3',
        question: 'Como está?',
        correlationId: ID,
      }).success,
    ).toBe(false);
  });
});

describe('reativar (enable)', () => {
  const base = {
    agent: 'U01',
    scope: 'agent',
    scope_ref: null,
    rule: null,
    changes: [],
    test_case: null,
    new_agent: null,
    feedback_id: null,
    owner_summary: 'Reativar o U01.',
  };
  it('é como desativar: sem texto, sem caso, escopo do agente', () => {
    expect(AgentRevision.safeParse({ ...base, kind: 'enable' }).success).toBe(true);
    expect(
      AgentRevision.safeParse({
        ...base,
        kind: 'enable',
        changes: [{ path: '.claude/agents/x.md', before: '', after: 'y' }],
      }).success,
    ).toBe(false);
    expect(AgentRevision.safeParse({ ...base, kind: 'enable', scope: 'all' }).success).toBe(false);
  });
});

describe('a decisão pedida por um agente da tela (agent.owner_decision)', () => {
  it('só aprovação, sem executor; o alvo é o agente, nunca uma escrita', () => {
    expect(PROPOSAL_CONTRACTS['agent.owner_decision'].execution).toBe('approval');
    const payload = {
      agent: 'U02',
      title: 'Destacar a oferta de outono',
      proposal: 'Você decide se destaca a oferta.',
      rationale: 'A fase de hoje é o outono.',
      ownerNote: ['O que é.', 'Por quê.', 'O que fazer.'],
      evidence: ['get_calendar'],
      assumptions: [],
    };
    expect(OwnerDecisionPayload.parse(payload)).toEqual(payload);
    expect(OwnerDecisionPayload.safeParse({ ...payload, agent: 'A3' }).success).toBe(false);
    expect(OwnerDecisionPayload.safeParse({ ...payload, ownerNote: ['só uma'] }).success).toBe(
      false,
    );
    expect(OwnerDecisionPayload.safeParse({ ...payload, budgetCents: 100 }).success).toBe(false);
  });
});
