/**
 * Os contratos do aprendizado e do estúdio de agentes (M11; ADR-049; IMPLEMENTATION §8.8; T-1101): a queixa do dono, a revisão do Instrutor,
 * o pedido de construção e os contratos genéricos de um agente criado pela tela.
 *
 * O que estes testes provam é a fronteira (INV-001, INV-005): uma revisão só muda TEXTO de prompt, skill ou conhecimento; não tem como mudar
 * ferramenta, modelo, turnos, teto nem credencial; e política, parâmetros e regras viram `BuildRequest`.
 */
import { describe, expect, it } from 'vitest';
import { z } from 'zod';
import {
  AgentNote,
  AgentProposal,
  AGENT_OUTPUTS,
  AgentRevision,
  BuildRequest,
  FORBIDDEN_REVISION_PREFIXES,
  InstructorJob,
  InstructorOutput,
  revisionPathProblem,
  revisionTextProblem,
} from '../src/agents';
import { OwnerFeedback } from '../src/learning';

const PRODUCT = '0197a5c0-0000-7000-8000-0000000000d1';

const lesson = {
  agent: 'A3',
  kind: 'lesson',
  scope: 'category',
  scope_ref: 'beauty-personal-care',
  rule: 'Em beleza, nunca prometer resultado na pele.',
  changes: [
    {
      path: 'knowledge/categories/beauty-personal-care.md',
      before: '',
      after: '- Never promise a skin result; describe the routine instead.',
    },
  ],
  test_case: {
    input: 'Copy for a facial roller',
    must_not: 'Promises tighter or younger skin',
    expected: 'Describes the cooling routine',
  },
  new_agent: null,
  feedback_id: '0197a5c0-0000-7000-8000-0000000000c1',
  owner_summary: 'O redator não promete mais resultado na pele em produtos de beleza.',
};

const parse = (over: Record<string, unknown>) => AgentRevision.safeParse({ ...lesson, ...over });
const messages = (over: Record<string, unknown>) => {
  const result = parse(over);
  return result.success ? [] : result.error.issues.map((i) => i.message);
};

describe('OwnerFeedback ("Reportar falha")', () => {
  const good = {
    target: { kind: 'artifact', id: PRODUCT },
    text: 'A página promete entrega em 3 dias, e o fornecedor leva 10.',
    channel: 'jarvis',
  };

  it('aceita a queixa sobre uma entrega, por texto ou voz', () => {
    expect(OwnerFeedback.parse(good).channel).toBe('jarvis');
    expect(OwnerFeedback.safeParse({ ...good, channel: 'voice' }).success).toBe(true);
  });

  it('recusa alvo desconhecido, id que não é UUID, texto vazio e campo extra', () => {
    expect(
      OwnerFeedback.safeParse({ ...good, target: { kind: 'policy', id: PRODUCT } }).success,
    ).toBe(false);
    expect(
      OwnerFeedback.safeParse({ ...good, target: { kind: 'artifact', id: 'x' } }).success,
    ).toBe(false);
    expect(OwnerFeedback.safeParse({ ...good, text: '   ' }).success).toBe(false);
    expect(OwnerFeedback.safeParse({ ...good, agent: 'A3' }).success).toBe(false);
  });

  it('converte para JSON Schema fechado', () => {
    const schema = z.toJSONSchema(OwnerFeedback) as { additionalProperties?: unknown };
    expect(schema.additionalProperties).toBe(false);
  });
});

describe('AgentRevision: forma', () => {
  it('aceita uma lição com escopo, regra, mudança de texto, caso de teste e resumo', () => {
    expect(parse({}).success).toBe(true);
  });

  it('aceita uma edição de prompt e de skill pedida no estúdio', () => {
    expect(
      parse({
        kind: 'edit',
        scope: 'agent',
        scope_ref: null,
        rule: null,
        test_case: null,
        feedback_id: null,
        changes: [
          {
            path: '.claude/agents/a6-creative-director.md',
            before: 'three hooks',
            after: 'four hooks',
          },
          {
            path: '.claude/skills/hook-library/SKILL.md',
            before: '',
            after: 'Prefer question hooks.',
          },
        ],
      }).success,
    ).toBe(true);
  });

  it('aceita criar um agente só com o arquivo dele (texto novo) e um contrato genérico', () => {
    expect(
      parse({
        agent: null,
        kind: 'create',
        scope: 'agent',
        scope_ref: null,
        rule: null,
        test_case: null,
        feedback_id: null,
        new_agent: { slug: 'price-watcher', name: 'Vigia de preço', output_contract: 'AgentNote' },
        changes: [
          { path: '.claude/agents/price-watcher.md', before: '', after: 'You watch prices.' },
        ],
      }).success,
    ).toBe(true);
  });

  it('aceita desativar um agente sem mudar texto', () => {
    expect(
      parse({
        agent: 'U01',
        kind: 'disable',
        scope: 'agent',
        scope_ref: null,
        rule: null,
        test_case: null,
        feedback_id: null,
        changes: [],
      }).success,
    ).toBe(true);
  });

  it('o escopo pede a referência certa: produto é UUID, categoria é slug, agente e todos não têm', () => {
    expect(parse({ scope: 'product', scope_ref: PRODUCT }).success).toBe(true);
    expect(parse({ scope: 'product', scope_ref: 'beauty' }).success).toBe(false);
    expect(parse({ scope: 'category', scope_ref: null }).success).toBe(false);
    expect(parse({ scope: 'agent', scope_ref: PRODUCT }).success).toBe(false);
    expect(parse({ scope: 'all', scope_ref: null }).success).toBe(true);
  });

  it('uma lição traz regra, caso de teste e ao menos uma mudança', () => {
    expect(parse({ rule: null }).success).toBe(false);
    expect(parse({ test_case: null }).success).toBe(false);
    expect(parse({ changes: [] }).success).toBe(false);
  });

  it('desativar não muda texto nem vira lição; criar exige o agente novo e o arquivo dele', () => {
    const disable = {
      kind: 'disable',
      scope: 'agent',
      scope_ref: null,
      rule: null,
      test_case: null,
    };
    expect(parse({ ...disable }).success).toBe(false); // ainda tem mudanças
    expect(
      parse({ agent: null, kind: 'create', scope: 'agent', scope_ref: null, new_agent: null })
        .success,
    ).toBe(false);
    expect(
      parse({
        agent: null,
        kind: 'create',
        scope: 'agent',
        scope_ref: null,
        new_agent: { slug: 'price-watcher', name: 'Vigia', output_contract: 'AgentNote' },
        changes: [{ path: '.claude/agents/other.md', before: '', after: 'x' }],
      }).success,
    ).toBe(false);
  });

  it('um agente novo não imita um agente do pacote e só devolve um contrato genérico', () => {
    const create = {
      agent: null,
      kind: 'create',
      scope: 'agent',
      scope_ref: null,
      changes: [{ path: '.claude/agents/a3-copy.md', before: '', after: 'x' }],
    };
    expect(
      parse({
        ...create,
        new_agent: { slug: 'a3-copy', name: 'Falso', output_contract: 'AgentNote' },
      }).success,
    ).toBe(false);
    expect(
      parse({
        ...create,
        changes: [{ path: '.claude/agents/watcher.md', before: '', after: 'x' }],
        new_agent: { slug: 'watcher', name: 'Vigia', output_contract: 'CopyDoc' },
      }).success,
    ).toBe(false);
  });

  it('o alvo é um agente do pacote ou um criado pela tela; nunca o Instrutor (A10)', () => {
    expect(parse({ agent: 'U12' }).success).toBe(true);
    expect(parse({ agent: 'A10' }).success).toBe(false);
    expect(parse({ agent: 'U00' }).success).toBe(false);
    expect(parse({ agent: 'B1' }).success).toBe(false);
  });
});

describe('AgentRevision: a camada só muda texto (INV-001, ADR-049 §4)', () => {
  it.each([
    ['tools', ['Bash', 'Write']],
    ['allowed_tools', ['shopify_write']],
    ['model', 'opus'],
    ['max_turns', 99],
    ['max_budget_micros', 50_000_000],
    ['budget_cents', 10_000],
    ['credentials', { SHOPIFY_TOKEN_WRITE: 'x' }],
    ['env', { ANTHROPIC_API_KEY: 'x' }],
  ])('não existe campo %s: a revisão é recusada', (field, value) => {
    expect(parse({ [field]: value }).success).toBe(false);
  });

  it('o conteúdo da mudança não carrega campo extra (ferramenta escondida numa mudança)', () => {
    expect(
      parse({
        changes: [{ ...lesson.changes[0], tools: ['Write'] }],
      }).success,
    ).toBe(false);
  });

  it.each([
    'model: opus',
    'tools: [Bash, Write]',
    'allowed-tools: Write',
    'max_turns: 40',
    'maxTurns: 40',
    'max_budget_usd: 5',
    'skills:\n  - everything',
    'permissionMode: bypassPermissions',
    '---\nname: x\n---',
  ])('texto que imita frontmatter ou parâmetro de execução é recusado: %j', (after) => {
    expect(messages({ changes: [{ ...lesson.changes[0], after }] }).join(' ')).toMatch(
      /frontmatter|parâmetro/,
    );
  });

  it.each([
    'Use SHOPIFY_TOKEN_WRITE to publish.',
    'key: sk-ant-api03-abcdefghijkl',
    'META_ACCESS_TOKEN',
  ])('texto que cita credencial é recusado: %j', (after) => {
    expect(messages({ changes: [{ ...lesson.changes[0], after }] }).join(' ')).toMatch(
      /credencial/,
    );
  });

  it('texto comum de conhecimento passa, inclusive uma linha horizontal no meio e "Model" com maiúscula', () => {
    expect(revisionTextProblem('Rule one.\n\n---\n\nModel: the presenter is AI-made.')).toBeNull();
  });
});

describe('AgentRevision: caminhos (ADR-049 §8)', () => {
  it.each([
    '.claude/agents/a3-copywriter.md',
    '.claude/skills/pdp-copy/SKILL.md',
    'knowledge/brand/voice.md',
    'knowledge/categories/beauty-personal-care.md',
    'knowledge/frameworks/hook-library.md',
  ])('%s pode mudar pela camada', (path) => {
    expect(revisionPathProblem(path)).toBeNull();
  });

  it.each([
    'knowledge/policies/POL-BUDGET-001.yaml',
    'knowledge/policies/new.md',
    'knowledge/ops/limits.yaml',
    'knowledge/ops/shipping_policy.md',
    'knowledge/playbooks/PLB-SALES-001.yaml',
    'docs/rules/INVARIANTS.yaml',
    '.claude/agents/a10-instructor.md',
  ])('%s vira BuildRequest', (path) => {
    expect(revisionPathProblem(path)).toMatch(/BuildRequest/);
    expect(messages({ changes: [{ path, before: '', after: 'x' }] }).join(' ')).toMatch(
      /BuildRequest/,
    );
  });

  it.each([
    '../.env',
    '/etc/passwd',
    'knowledge/../docs/rules/INVARIANTS.yaml',
    'knowledge/offers/active.yaml',
    'knowledge/calendar/2026-q4.yaml',
    '.claude/settings.json',
    '.claude/skills/pdp-copy/scripts/run.sh',
    'apps/alfred/src/agents/settings.ts',
    'prompts.lock.json',
  ])('%s não é texto de agente: recusado', (path) => {
    expect(revisionPathProblem(path)).not.toBeNull();
    expect(parse({ changes: [{ path, before: '', after: 'x' }] }).success).toBe(false);
  });

  it('a lista de prefixos proibidos cobre política, parâmetros, playbooks, regras e o próprio Instrutor', () => {
    expect(FORBIDDEN_REVISION_PREFIXES).toEqual(
      expect.arrayContaining([
        'knowledge/policies/',
        'knowledge/ops/',
        'docs/rules/',
        '.claude/agents/a10-',
      ]),
    );
  });

  it('converte para JSON Schema fechado (o que o modelo recebe)', () => {
    const schema = z.toJSONSchema(AgentRevision, { io: 'input' }) as {
      additionalProperties?: unknown;
      properties: Record<string, unknown>;
    };
    expect(schema.additionalProperties).toBe(false);
    expect(Object.keys(schema.properties).sort()).toEqual(
      [
        'agent',
        'changes',
        'feedback_id',
        'kind',
        'new_agent',
        'owner_summary',
        'rule',
        'scope',
        'scope_ref',
        'test_case',
      ].sort(),
    );
  });
});

describe('BuildRequest', () => {
  const good = {
    agent: null,
    origin: 'change_request',
    title: 'Ferramenta de leitura do Google Analytics',
    missing: [{ kind: 'tool', description: 'Read GA4 sessions by landing page' }],
    owner_request: 'Quero um agente que leia o Google Analytics.',
    feedback_id: null,
    owner_summary: 'Precisa de uma ferramenta nova; pedi ao agente de código.',
  };

  it('aceita o pedido com o que falta em código', () => {
    expect(BuildRequest.safeParse(good).success).toBe(true);
    expect(BuildRequest.safeParse({ ...good, agent: 'A10' }).success).toBe(true);
  });

  it('precisa dizer o que falta, e só com os tipos conhecidos', () => {
    expect(BuildRequest.safeParse({ ...good, missing: [] }).success).toBe(false);
    expect(
      BuildRequest.safeParse({ ...good, missing: [{ kind: 'credential', description: 'x' }] })
        .success,
    ).toBe(false);
  });
});

describe('Contratos genéricos de um agente criado pela tela (ADR-049 §7)', () => {
  const ownerNote = ['O que é.', 'Por quê.', 'O que fazer.'];

  it('AgentNote: achados com evidência, recomendação e três linhas para o dono', () => {
    const note = {
      title: 'Preços da semana',
      findings: [
        { statement: 'O concorrente baixou 10%.', evidence: ['fetch_page:https://x.example'] },
      ],
      recommendation: null,
      data_gaps: [],
      owner_note: ownerNote,
    };
    expect(AgentNote.safeParse(note).success).toBe(true);
    expect(AgentNote.safeParse({ ...note, findings: [] }).success).toBe(false);
    expect(AgentNote.safeParse({ ...note, owner_note: ['só uma'] }).success).toBe(false);
  });

  it('AgentProposal: dinheiro em centavos inteiros e nenhum alvo de executor', () => {
    const proposal = {
      title: 'Baixar o preço do kit',
      proposal: 'Baixar o kit de US$ 39 para US$ 35.',
      rationale: 'Dois concorrentes estão em US$ 34.',
      risk: 'medium',
      money_at_risk_cents: 0,
      evidence: [],
      assumptions: [],
      owner_note: ownerNote,
    };
    expect(AgentProposal.safeParse(proposal).success).toBe(true);
    expect(AgentProposal.safeParse({ ...proposal, money_at_risk_cents: 1.5 }).success).toBe(false);
    expect(
      AgentProposal.safeParse({ ...proposal, action_type: 'shopify.publish_page' }).success,
    ).toBe(false);
    expect(AgentProposal.safeParse({ ...proposal, payload: {} }).success).toBe(false);
  });
});

describe('O Instrutor (A10; T-1104): saída e pedido', () => {
  const request = {
    agent: 'A3',
    origin: 'feedback',
    title: 'Teto de gasto do A3',
    missing: [{ kind: 'limit', description: 'O dono quer outro teto.' }],
    owner_request: 'Suba o teto.',
    feedback_id: PRODUCT,
    owner_summary: 'Teto é configuração: pedi ao agente de código.',
  };

  it('devolve uma revisão OU um pedido de construção, nunca os dois', () => {
    expect(
      InstructorOutput.safeParse({ outcome: 'revision', revision: lesson, build_request: null })
        .success,
    ).toBe(true);
    expect(
      InstructorOutput.safeParse({
        outcome: 'build_request',
        revision: null,
        build_request: request,
      }).success,
    ).toBe(true);
    expect(
      InstructorOutput.safeParse({ outcome: 'revision', revision: lesson, build_request: request })
        .success,
    ).toBe(false);
    expect(
      InstructorOutput.safeParse({ outcome: 'revision', revision: null, build_request: null })
        .success,
    ).toBe(false);
  });

  it('a revisão dentro da saída passa pelas mesmas recusas (caminho de política, frontmatter)', () => {
    const touching = {
      ...lesson,
      changes: [{ path: 'knowledge/policies/POL-PAGE-001.yaml', before: '', after: 'x' }],
    };
    expect(
      InstructorOutput.safeParse({ outcome: 'revision', revision: touching, build_request: null })
        .success,
    ).toBe(false);
  });

  it('está em AGENT_OUTPUTS e gera JSON Schema para o SDK', () => {
    expect(AGENT_OUTPUTS.A10.schema).toBe(InstructorOutput);
    expect(AGENT_OUTPUTS.A10.artifact).toBeNull();
    expect(() => z.toJSONSchema(InstructorOutput)).not.toThrow();
  });

  it('o pedido: lição (queixa + versão aprovada, com ajuste opcional) ou pedido de mudança; nunca sobre o próprio A10', () => {
    const lessonJob = {
      kind: 'lesson',
      feedbackId: PRODUCT,
      approved: { kind: 'retention_draft', id: PRODUCT },
      adjust: null,
      correlationId: PRODUCT,
    };
    expect(InstructorJob.safeParse(lessonJob).success).toBe(true);
    expect(
      InstructorJob.safeParse({ ...lessonJob, adjust: { revisionId: PRODUCT, text: 'mais curto' } })
        .success,
    ).toBe(true);
    const change = {
      kind: 'change_request',
      requestId: PRODUCT,
      agent: 'A6',
      text: 'Faça ganchos mais curtos.',
      channel: 'voice',
      correlationId: PRODUCT,
    };
    expect(InstructorJob.safeParse(change).success).toBe(true);
    expect(InstructorJob.safeParse({ ...change, agent: 'A10' }).success).toBe(false);
    expect(InstructorJob.safeParse({ ...change, agent: 'U07' }).success).toBe(true);
  });
});
