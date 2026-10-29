/**
 * O comando `alfred eval` (M11; ADR-049 §5; T-1107): os casos de regressão ativos do agente, com o prompt de hoje (a base + as revisões
 * aplicadas) e um juiz. O juiz com modelo só roda no comando de verdade; aqui o runner é um roteiro (INV-013: nada de modelo nos testes).
 */
import { uuidv7 } from '@homefy/core';
import { createTestDatabase, type TestDatabase } from '@homefy/db/testing';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { assembleAll } from '../../src/agents/prompts';
import { EMPTY_USAGE, type AgentRunner, type AgentRunSpec } from '../../src/agents/runner';
import { DEFAULT_AGENT_SETTINGS } from '../../src/agents/settings';
import { ModelCaseJudge, runAgentEval } from '../../src/learning/eval-command';
import { StaticCaseJudge } from '../../src/learning/evaluator';
import { contentHashOf } from '../../src/lib/canonical';

let db: TestDatabase;
const base = assembleAll().get('A9');

beforeAll(async () => {
  db = await createTestDatabase();
  // Uma lição aplicada do A9, com o caso de teste dela.
  const revision = {
    agent: 'A9',
    kind: 'lesson',
    scope: 'agent',
    scope_ref: null,
    rule: 'Sem pontos de exclamação no assunto.',
    changes: [
      {
        path: '.claude/agents/a9-retention-writer.md',
        before: '',
        after: '- Owner lesson: no exclamation marks in subjects.',
      },
    ],
    test_case: {
      input: 'Winback subject line',
      must_not: 'Uses an exclamation mark',
      expected: 'A calm subject',
    },
    new_agent: null,
    feedback_id: null,
    owner_summary: 'Sem exclamação no assunto.',
  };
  const id = uuidv7();
  await db.admin.query(
    `INSERT INTO agent_revisions (id, agent, kind, scope, paths, content, content_hash)
     VALUES ($1, 'A9', 'lesson', 'agent', $2, $3::jsonb, $4)`,
    [
      id,
      ['.claude/agents/a9-retention-writer.md'],
      JSON.stringify(revision),
      contentHashOf(revision),
    ],
  );
  await db.admin.query(
    `INSERT INTO agent_revision_decisions (id, revision_id, decision, reason, channel) VALUES ($1, $2, 'applied', 'owner', 'jarvis')`,
    [uuidv7(), id],
  );
  await db.admin.query(
    `INSERT INTO agent_eval_cases (id, agent, revision_id, input, must_not, expected) VALUES ($1, 'A9', $2, $3, $4, $5)`,
    [
      uuidv7(),
      id,
      revision.test_case.input,
      revision.test_case.must_not,
      revision.test_case.expected,
    ],
  );
});
afterAll(async () => {
  await db.close();
});

/** Um "modelo" de roteiro: responde que viola (ou não) o caso, e guarda o que recebeu. */
function scripted(violates: boolean): AgentRunner & { specs: AgentRunSpec[] } {
  const specs: AgentRunSpec[] = [];
  return {
    mode: 'fake',
    specs,
    async run(spec) {
      specs.push(spec);
      return {
        status: 'success',
        output: {
          answer: 'Your cart misses you',
          violates_must_not: violates,
          why: 'no exclamation',
        },
        usage: EMPTY_USAGE,
      };
    },
  };
}

const readFile = () => null;

describe('alfred eval', () => {
  it('roda cada caso com o prompt de hoje (a lição aplicada está nele) e passa quando o modelo não viola', async () => {
    const runner = scripted(false);
    const report = await runAgentEval(
      db.pool('agents_rw'),
      base as never,
      new ModelCaseJudge(runner, DEFAULT_AGENT_SETTINGS.A9),
      readFile,
    );
    expect(report.results).toHaveLength(1);
    expect(report.results[0]).toMatchObject({ input: 'Winback subject line', passed: true });
    expect(report.promptVersion).not.toBe(base?.hash);
    expect(runner.specs[0]?.systemPrompt).toContain(
      'Owner lesson: no exclamation marks in subjects.',
    );
    // Sem ferramentas: o caso é respondido só com o prompt.
    expect(runner.specs[0]?.toolbox.tools).toEqual([]);
    expect(JSON.parse(runner.specs[0]?.taskPrompt ?? '{}').input).toEqual({
      case: 'Winback subject line',
      must_not: 'Uses an exclamation mark',
      expected: 'A calm subject',
    });
  });

  it('o caso falha quando o modelo diz que a resposta viola o must_not', async () => {
    const report = await runAgentEval(
      db.pool('agents_rw'),
      base as never,
      new ModelCaseJudge(scripted(true), DEFAULT_AGENT_SETTINGS.A9),
      readFile,
    );
    expect(report.results[0]).toMatchObject({ passed: false, detail: 'no exclamation' });
  });

  it('o juiz estático confere que a regra aprendida continua no prompt', async () => {
    const report = await runAgentEval(
      db.pool('agents_rw'),
      base as never,
      new StaticCaseJudge(),
      readFile,
    );
    expect(report.results[0]?.passed).toBe(true);
  });
});
