/**
 * INV-001 no processo de agentes (T-203): quem lê conteúdo não confiável e roda um LLM não tem como PUBLICAR nem MOVER DINHEIRO.
 * Três camadas, cada uma com o seu teste:
 *  1. o SUBPROCESSO do agente (o `query()` do SDK) recebe um ambiente de três variáveis, mesmo que o processo pai esteja cheio
 *     de segredos;
 *  2. o CÓDIGO de `src/agents` não lê o ambiente do processo, não importa executor nem conector, e as ferramentas só leem;
 *  3. o BANCO, pelo papel `agents_rw`, nega a escrita em tudo que decide, aprova, limita ou executa.
 * (O boot que recusa `*_WRITE` está em `boot-agents.test.ts`; a matriz completa de papéis, em `packages/db/test/roles.test.ts`.)
 */
import { readdirSync, readFileSync, statSync } from 'node:fs';
import { join, relative, sep } from 'node:path';
import { fileURLToPath } from 'node:url';
import { uuidv7 } from '@homefy/core';
import { appendEvent } from '@homefy/db';
import { createTestDatabase, type TestDatabase } from '@homefy/db/testing';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { z } from 'zod';
import { SdkAgentRunner, type SdkModule } from '../../src/agents/runner.sdk';
import type { AgentRunSpec } from '../../src/agents/runner';
import { captureLogger } from '../helpers';

const SRC = fileURLToPath(new URL('../../src', import.meta.url));
const AGENTS = join(SRC, 'agents');

describe('INV-001 · o subprocesso do agente só enxerga PATH, HOME e a chave da Anthropic', () => {
  it('mesmo com o processo pai cheio de segredos e de credenciais de escrita', () => {
    const polluted = {
      DATABASE_URL: 'postgres://api_rw:senha@db/homefy',
      MIGRATE_DATABASE_URL: 'postgres://postgres:admin@db/homefy',
      SESSION_SECRET: 's'.repeat(40),
      SHOPIFY_TOKEN_WRITE: 'shpat_escrita',
      META_MCP_TOKEN_WRITE: 'meta_escrita',
      KLAVIYO_MCP_TOKEN_WRITE: 'klaviyo_escrita',
      EVOLUTION_API_KEY_WRITE: 'evo_escrita',
      R2_KEY_WRITE: 'r2_escrita',
      SHOPIFY_TOKEN_READ: 'shpat_leitura',
      // A credencial de pesquisa do WinningHunter (M5a): de leitura, mas mesmo assim NUNCA chega ao subprocesso (INV-001).
      WINNINGHUNTER_API_KEY: 'winninghunter-leitura-escapou',
      AWS_SECRET_ACCESS_KEY: 'aws',
    };
    const before = { ...process.env };
    Object.assign(process.env, polluted);
    try {
      // `buildOptions` precisa do SDK só para montar o servidor MCP: um falso basta, o que se prova é o `env`.
      const sdk = {
        createSdkMcpServer: () => ({ name: 'alfred' }),
        tool: () => ({}),
        query: () => (async function* () {})(),
      } as unknown as SdkModule;
      const runner = new SdkAgentRunner({
        sdk,
        apiKey: 'chave-de-teste',
        logger: captureLogger(),
      });
      const spec = {
        agent: 'A1',
        model: 'sonnet',
        systemPrompt: 'p',
        promptVersion: 'a'.repeat(64),
        taskPrompt: '{}',
        input: {},
        outputSchema: { type: 'object' },
        maxTurns: 3,
        maxBudgetMicros: 100_000,
        timeoutMs: 1_000,
        builtinTools: [],
        toolbox: {
          tools: [
            { name: 'echo', description: 'd', shape: { text: z.string() }, run: async () => ({}) },
          ],
          call: async () => ({}),
        },
        signal: new AbortController().signal,
      } satisfies AgentRunSpec;
      const options = runner.buildOptions(spec, new AbortController());

      expect(runner.mode).toBe('sdk');
      expect(Object.keys(options.env ?? {}).sort()).toEqual(['ANTHROPIC_API_KEY', 'HOME', 'PATH']);
      expect(JSON.stringify(options)).not.toMatch(
        /_WRITE|shpat_|meta_escrita|postgres:\/\/|winninghunter-leitura/,
      );
      expect(options.settingSources).toEqual([]);
      expect(options.strictMcpConfig).toBe(true);
      expect(options.persistSession).toBe(false);
    } finally {
      for (const key of Object.keys(polluted)) {
        if (key in before) process.env[key] = before[key];
        else delete process.env[key];
      }
    }
  });
});

function sourceFiles(dir: string): string[] {
  return readdirSync(dir).flatMap((entry) => {
    const path = join(dir, entry);
    return statSync(path).isDirectory() ? sourceFiles(path) : path.endsWith('.ts') ? [path] : [];
  });
}
const agentFiles = sourceFiles(AGENTS);
const rel = (file: string): string => relative(SRC, file).split(sep).join('/');

describe('INV-001 · o código dos agentes', () => {
  it('há código para varrer (o teste não passa por vazio)', () => {
    expect(agentFiles.length).toBeGreaterThan(20);
  });

  it('só o adaptador do SDK lê o ambiente do processo (PATH), e nenhuma ferramenta o lê', () => {
    const readers = agentFiles
      .filter((f) => /\bprocess\.env\b/.test(readFileSync(f, 'utf8')))
      .map(rel);
    expect(readers).toEqual(['agents/runner.sdk.ts']);
    for (const file of agentFiles.filter((f) => rel(f).startsWith('agents/tools/'))) {
      expect(readFileSync(file, 'utf8'), rel(file)).not.toMatch(/\bprocess\.env\b/);
    }
  });

  it('não importa executor, conector de plataforma nem o ponto de entrada de outro processo', () => {
    for (const file of agentFiles) {
      const imports = [...readFileSync(file, 'utf8').matchAll(/from\s+'([^']+)'/g)].map(
        (m) => m[1] as string,
      );
      for (const target of imports) {
        // A única exceção é o conector do WinningHunter, SÓ de leitura (D-05, G-154): a credencial dele vive no processo dos agentes
        // (G-158) e ele não escreve em plataforma nenhuma; os conectores com credencial de escrita continuam proibidos.
        const allowed = /connectors\/winninghunter(?:\/|$)/.test(target);
        if (allowed) continue;
        expect(target, `${rel(file)} importa ${target}`).not.toMatch(
          /executors|connectors|main\.(?:executor|api|scheduler)/,
        );
      }
    }
  });

  it('as ferramentas só leem: nenhum comando SQL de escrita além do registro da página lida', () => {
    const writes: string[] = [];
    for (const file of agentFiles.filter((f) => rel(f).startsWith('agents/tools/'))) {
      const text = readFileSync(file, 'utf8');
      for (const m of text.matchAll(/\b(INSERT\s+INTO|UPDATE|DELETE\s+FROM)\s+([a-z_]+)/g)) {
        writes.push(`${rel(file)}: ${m[1]} ${m[2]}`);
      }
    }
    // A única escrita de uma ferramenta é a linha de `evidence` da página que o agente leu (somente-inserção).
    expect(writes).toEqual(['agents/tools/page.ts: INSERT INTO evidence']);
  });

  it('o runtime escreve só o que o papel agents_rw pode: tarefas, artefatos, fatos, frases, evidências, custo, relatórios de insight, rascunhos de e-mail, revisões e pedidos de construção propostos, o cartão da lição (proposta) e eventos', () => {
    const text = readFileSync(join(AGENTS, 'runtime.ts'), 'utf8');
    const tables = new Set(
      [...text.matchAll(/\b(?:INSERT\s+INTO|UPDATE)\s+([a-z_]+)/g)].map((m) => m[1] as string),
    );
    expect([...tables].sort()).toEqual([
      'agent_revisions',
      'agent_tasks',
      'artifacts',
      'build_requests',
      'copy_claims',
      'cost_ledger',
      'insight_reports',
      'product_facts',
      'proposals',
      'retention_drafts',
    ]);
  });
});

describe('INV-001 · o banco nega ao papel agents_rw o que decide, aprova, limita e executa', () => {
  let db: TestDatabase;
  beforeAll(async () => {
    db = await createTestDatabase();
  });
  afterAll(async () => {
    await db.close();
  });

  const DENIED = [
    ['INSERT em actions', `INSERT INTO actions (id) VALUES (gen_random_uuid())`],
    ['UPDATE em actions', `UPDATE actions SET status = 'x'`],
    ['INSERT em approvals', `INSERT INTO approvals (id) VALUES (gen_random_uuid())`],
    ['UPDATE em approvals', `UPDATE approvals SET decision = 'approve'`],
    ['INSERT em policy_decisions', `INSERT INTO policy_decisions (id) VALUES (gen_random_uuid())`],
    ['SELECT em limits', `SELECT * FROM limits`],
    [
      'INSERT em limits',
      `INSERT INTO limits (key, value, updated_by) VALUES ('a.b', 1, 'agent:A1')`,
    ],
    ['SELECT em autonomy_levels', `SELECT * FROM autonomy_levels`],
    ['UPDATE em autonomy_levels', `UPDATE autonomy_levels SET level = 3`],
    ['UPDATE em killswitch', `UPDATE killswitch SET level = 0`],
    ['INSERT em workflow_runs', `INSERT INTO workflow_runs (id) VALUES (gen_random_uuid())`],
    ['UPDATE em workflow_steps', `UPDATE workflow_steps SET status = 'succeeded'`],
    ['UPDATE em products (estágio)', `UPDATE products SET stage = 'PUBLISHED'`],
    [
      'INSERT em products',
      `INSERT INTO products (id, title, stage) VALUES (gen_random_uuid(), 'x', 'SUBMITTED')`,
    ],
    ['SELECT em cost_ledger (não lê o que já gastou)', `SELECT * FROM cost_ledger`],
    ['SELECT em passkeys', `SELECT * FROM passkeys`],
    ['SELECT em sessions', `SELECT * FROM sessions`],
    ['UPDATE em proposals', `UPDATE proposals SET status = 'allowed'`],
    // M11 (ADR-049 §3): o Instrutor propõe; aplicar uma revisão e gravar o caso de regressão são atos do dono, pela API.
    [
      'INSERT em agent_revision_decisions (aplicar uma lição)',
      `INSERT INTO agent_revision_decisions (id) VALUES (gen_random_uuid())`,
    ],
    ['INSERT em agent_eval_cases', `INSERT INTO agent_eval_cases (id) VALUES (gen_random_uuid())`],
    ['INSERT em owner_feedback', `INSERT INTO owner_feedback (id) VALUES (gen_random_uuid())`],
  ] as const;

  it.each(DENIED)('%s é negado', async (_what, sql) => {
    await expect(db.pool('agents_rw').query(sql)).rejects.toMatchObject({
      message: expect.stringMatching(/permission denied/i),
    });
  });

  it('e não consegue assinar um evento como outra identidade (operador, sistema, motor, executor)', async () => {
    for (const actor of ['operator', 'system', 'engine:E3', 'executor:X1']) {
      await expect(
        appendEvent(db.pool('agents_rw'), {
          id: uuidv7(),
          type: 'agent.task.started',
          subjectType: 'agent_task',
          subjectId: uuidv7(),
          actor,
          correlationId: uuidv7(),
          payload: { taskId: uuidv7(), agent: 'A1', model: 'sonnet' },
        }),
        actor,
      ).rejects.toMatchObject({ code: '42501' });
    }
  });
});
