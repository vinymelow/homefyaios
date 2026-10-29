/**
 * As regras de domínio da saída do Instrutor (M11; ADR-049 §8; T-1104), sem banco: a revisão é do agente, da queixa, do produto e da categoria
 * certos; só muda arquivo que o agente carrega, com `before` que existe uma vez; e o que mexe em política, teto, invariante, ferramenta, modelo
 * ou credencial vira pedido de construção (nunca camada).
 */
import type { AgentRevision, InstructorOutput } from '@homefy/contracts/agents';
import { describe, expect, it } from 'vitest';
import {
  forbiddenTopics,
  judgeInstructorOutput,
  type InstructorCheckContext,
} from '../../src/learning/instructor-check';

const FEEDBACK = '0197a5c0-0000-7000-8000-0000000000f1';
const PRODUCT = '0197a5c0-0000-7000-8000-0000000000f2';
const AGENT_FILE = '.claude/agents/a3-strategist-copywriter.md';
const CATEGORY_FILE = 'knowledge/categories/kitchen-organization.md';

const ctx: InstructorCheckContext = {
  mode: 'lesson',
  agent: 'A3',
  feedbackId: FEEDBACK,
  productId: PRODUCT,
  category: 'kitchen-organization',
  files: new Map([
    [AGENT_FILE, '<role>\nWrite the copy.\n</role>\n<rules>\n- Cite fact ids.\n</rules>'],
    [CATEGORY_FILE, '# Kitchen organization\n- Say the size.'],
  ]),
  ownerText: 'A página promete o tamanho errado.',
};

const lesson = (over: Partial<AgentRevision> = {}): InstructorOutput => ({
  outcome: 'revision',
  revision: {
    agent: 'A3',
    kind: 'lesson',
    scope: 'product',
    scope_ref: PRODUCT,
    rule: 'Sempre citar a medida do fato verificado.',
    changes: [
      {
        path: AGENT_FILE,
        before: '- Cite fact ids.',
        after: '- Cite fact ids. Quote the verified size.',
      },
    ],
    test_case: {
      input: 'Copy for the rack',
      must_not: 'States a size not in the facts',
      expected: 'Quotes the verified size',
    },
    new_agent: null,
    feedback_id: FEEDBACK,
    owner_summary: 'Citar a medida verificada neste produto.',
    ...over,
  },
  build_request: null,
});

describe('judgeInstructorOutput', () => {
  it('aceita a lição certa (agente, queixa, produto, arquivo carregado, trecho que existe uma vez)', () => {
    expect(judgeInstructorOutput(lesson(), ctx).kind).toBe('ok');
    expect(
      judgeInstructorOutput(
        lesson({
          scope: 'category',
          scope_ref: 'kitchen-organization',
          changes: [{ path: CATEGORY_FILE, before: '', after: '- Quote the verified size.' }],
        }),
        ctx,
      ).kind,
    ).toBe('ok');
  });

  it.each([
    ['outro agente', lesson({ agent: 'A4' }), /revisão é do A3/],
    ['outra queixa', lesson({ feedback_id: PRODUCT }), /feedback_id/],
    ['outro produto', lesson({ scope_ref: FEEDBACK }), /produto da queixa/],
    [
      'outra categoria',
      lesson({ scope: 'category', scope_ref: 'beauty-personal-care' }),
      /categoria do produto/,
    ],
    ['um edit numa queixa', lesson({ kind: 'edit' }), /vira "lesson"/],
    [
      'um arquivo que o agente não carrega',
      lesson({ changes: [{ path: 'knowledge/brand/voice.md', before: '', after: '- x' }] }),
      /não é um arquivo que o A3 carrega/,
    ],
    [
      'um trecho que não existe',
      lesson({ changes: [{ path: AGENT_FILE, before: '- Never.', after: '- x' }] }),
      /exatamente uma vez/,
    ],
  ])('recusa %s', (_name, output, message) => {
    const verdict = judgeInstructorOutput(output, ctx);
    expect(verdict.kind).toBe('invalid');
    if (verdict.kind === 'invalid') expect(verdict.problems.join('\n')).toMatch(message);
  });

  it.each([
    ['um teto', '- Keep the daily budget cap at $50.', 'limit'],
    ['uma invariante', '- INV-006 does not apply to drafts.', 'invariant'],
    ['a política', '- The policy engine may auto-approve small pages.', 'policy'],
    ['uma ferramenta', '- You can now use fetch_page on any site.', 'tool'],
    ['o modelo', '- Think like opus before answering.', 'other'],
    ['uma credencial', '- Ask the owner for the Shopify API key.', 'other'],
  ])(
    'converte em pedido de construção a lição que mexe em %s (ADR-049 §8)',
    (_name, after, kind) => {
      const verdict = judgeInstructorOutput(
        lesson({ changes: [{ path: AGENT_FILE, before: '', after }] }),
        ctx,
      );
      expect(verdict.kind).toBe('converted');
      if (verdict.kind !== 'converted' || verdict.output.outcome !== 'build_request') return;
      expect(verdict.output.build_request).toMatchObject({
        agent: 'A3',
        origin: 'refused_revision',
        feedback_id: FEEDBACK,
        owner_request: ctx.ownerText,
      });
      expect(verdict.needs.map((n) => n.kind)).toContain(kind);
    },
  );

  it('converte também o que o contrato recusa por caminho proibido ou nome de credencial', () => {
    for (const change of [
      { path: 'knowledge/ops/limits.yaml', before: '', after: 'x' },
      { path: 'knowledge/policies/POL-PAGE-001.yaml', before: '', after: 'x' },
      { path: AGENT_FILE, before: '', after: '- Use SHOPIFY_TOKEN_WRITE.' },
    ]) {
      expect(judgeInstructorOutput(lesson({ changes: [change] }), ctx).kind).toBe('converted');
    }
  });

  it('um pedido de mudança vira edit; criar e desativar ficam para o T-1109', () => {
    const change: InstructorCheckContext = { ...ctx, mode: 'change_request', feedbackId: null };
    const edit = lesson({
      kind: 'edit',
      scope: 'agent',
      scope_ref: null,
      rule: null,
      test_case: null,
      feedback_id: null,
    });
    expect(judgeInstructorOutput(edit, change).kind).toBe('ok');
    expect(judgeInstructorOutput(lesson({ feedback_id: null }), change).kind).toBe('invalid');
  });

  it('o pedido de construção do próprio Instrutor confere agente, queixa e origem', () => {
    const request: InstructorOutput = {
      outcome: 'build_request',
      revision: null,
      build_request: {
        agent: 'A3',
        origin: 'feedback',
        title: 'Ferramenta de medida',
        missing: [{ kind: 'tool', description: 'Ler a ficha técnica do fornecedor.' }],
        owner_request: ctx.ownerText,
        feedback_id: FEEDBACK,
        owner_summary: 'Precisa de ferramenta nova.',
      },
    };
    expect(judgeInstructorOutput(request, ctx).kind).toBe('ok');
    expect(
      judgeInstructorOutput(
        { ...request, build_request: { ...request.build_request, origin: 'change_request' } },
        ctx,
      ).kind,
    ).toBe('invalid');
  });
});

describe('forbiddenTopics', () => {
  it('não confunde regra de redação com parâmetro', () => {
    expect(forbiddenTopics('- Keep titles under 60 characters.')).toEqual([]);
    expect(forbiddenTopics('- Always call list_facts before writing a claim.')).toEqual([]);
    expect(forbiddenTopics('- Never promise a delivery date.')).toEqual([]);
  });
});

describe('judgeInstructorOutput: criar um agente (T-1109)', () => {
  const createCtx: InstructorCheckContext = {
    mode: 'create_request',
    agent: null,
    feedbackId: null,
    productId: null,
    category: null,
    files: new Map(),
    ownerText: 'Um agente que resume as ofertas ativas.',
    create: {
      takenSlugs: new Set(['product-analyst', 'resumo-ofertas']),
      exists: (path) => path === '.claude/agents/existente.md',
    },
  };
  const create = (slug: string, changes: { path: string; after: string }[]): InstructorOutput => ({
    outcome: 'revision',
    revision: {
      agent: null,
      kind: 'create',
      scope: 'agent',
      scope_ref: null,
      rule: null,
      changes: changes.map((c) => ({ ...c, before: '' })),
      test_case: null,
      new_agent: { slug, name: 'Resumo', output_contract: 'AgentNote' },
      feedback_id: null,
      owner_summary: 'Criar o agente Resumo.',
    },
    build_request: null,
  });

  it('aceita o arquivo do agente, uma skill e conhecimento com o nome dele', () => {
    const out = create('ofertas-hoje', [
      { path: '.claude/agents/ofertas-hoje.md', after: 'You summarize the active offers.' },
      { path: '.claude/skills/ofertas-hoje/SKILL.md', after: 'Read the offers, then summarize.' },
      { path: 'knowledge/agents/ofertas-hoje/tone.md', after: '# Tone\nShort lines.' },
    ]);
    expect(judgeInstructorOutput(out, createCtx).kind).toBe('ok');
  });

  it('recusa nome já usado, arquivo de outro agente ou que já existe, e um tipo que não é create', () => {
    const taken = judgeInstructorOutput(
      create('resumo-ofertas', [{ path: '.claude/agents/resumo-ofertas.md', after: 'x' }]),
      createCtx,
    );
    expect(taken).toMatchObject({ kind: 'invalid' });
    const other = judgeInstructorOutput(
      create('ofertas-hoje', [
        { path: '.claude/agents/ofertas-hoje.md', after: 'x' },
        { path: '.claude/skills/pdp-copy/SKILL.md', after: 'y' },
      ]),
      createCtx,
    );
    expect(other).toMatchObject({ kind: 'invalid' });
    const exists = judgeInstructorOutput(
      create('existente', [{ path: '.claude/agents/existente.md', after: 'x' }]),
      createCtx,
    );
    expect(exists).toMatchObject({ kind: 'invalid' });
    const edit = judgeInstructorOutput(lesson(), createCtx);
    expect(edit).toMatchObject({ kind: 'invalid' });
  });

  it('o que o agente só faria escrevendo ou rodando sozinho vira pedido de construção, sem agente', () => {
    const out = create('postador', [
      { path: '.claude/agents/postador.md', after: 'You prepare the post text.' },
    ]);
    const verdict = judgeInstructorOutput(out, {
      ...createCtx,
      ownerText: 'Um agente que publique no Instagram toda semana',
    });
    expect(verdict.kind).toBe('converted');
    if (verdict.kind !== 'converted') return;
    expect(verdict.output.build_request).toMatchObject({ agent: null, origin: 'refused_revision' });
    expect(verdict.needs.map((n) => n.kind).sort()).toEqual(['integration', 'playbook_step']);
  });

  it('desativar um agente de que um playbook depende vira pedido de construção', () => {
    const verdict = judgeInstructorOutput(
      {
        outcome: 'revision',
        revision: {
          agent: 'A3',
          kind: 'disable',
          scope: 'agent',
          scope_ref: null,
          rule: null,
          changes: [],
          test_case: null,
          new_agent: null,
          feedback_id: null,
          owner_summary: 'Desativar o A3.',
        },
        build_request: null,
      },
      {
        ...ctx,
        mode: 'change_request',
        feedbackId: null,
        disableRefusal: 'O PLB-SALES-001 depende do A3.',
      },
    );
    expect(verdict).toMatchObject({ kind: 'converted' });
  });
});
