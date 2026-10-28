/**
 * O carregador base + camada (M11; ADR-049 §4; IMPLEMENTATION §8.8; T-1103): o prompt de uma tarefa = os arquivos do repositório (a base, cujo
 * hash continua sendo o de `prompts.lock.json`) + as revisões que o DONO aplicou (a camada, lida do banco). A versão gravada em
 * `agent_tasks.prompt_version` é o hash composto. Postgres real; o modelo é o dos roteiros.
 *
 * O que se prova:
 *   - a camada só muda TEXTO: modelo, turnos, teto, prazo, ferramentas e o esquema de saída da tarefa são os mesmos com e sem ela (INV-001);
 *   - revisão que não está aplicada (proposta ou rejeitada) não entra; a que não passa no contrato, toca caminho proibido ou traz frontmatter
 *     também não; a que não acha o trecho é pulada inteira;
 *   - o escopo vale: `agent` só no agente, `product` só no produto, `category` só na categoria, `all` em todos;
 *   - `AGENT_OVERLAY=off` volta à base, mesmo com revisões aplicadas no banco; desfazer (a inversa) devolve o texto da base.
 */
import { createHash } from 'node:crypto';
import type { AgentRevision } from '@homefy/contracts/agents';
import { uuidv7 } from '@homefy/core';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { ConfigError, loadAgentsConfig } from '../../src/config';
import {
  PromptOverlay,
  baseOnly,
  composePrompt,
  readAppliedRevisions,
  type AppliedRevision,
} from '../../src/agents/overlay';
import { assembleAll, readLock, type AssembledPrompt } from '../../src/agents/prompts';
import { FakeAgentRunner } from '../../src/agents/runner.fake';
import type { AgentRunSpec, AgentRunner, RunOutcome } from '../../src/agents/runner';
import { AgentRuntime } from '../../src/agents/runtime';
import { DEFAULT_AGENT_SETTINGS } from '../../src/agents/settings';
import { FixturePageFetcher } from '../../src/agents/web/fixture-fetcher';
import { captureLogger } from '../helpers';
import { policyTools } from '../../src/agents/tools/policy';
import { createAgentRig, NOW, seedProduct, toolContext, type AgentRig } from './helpers';

const PROMPTS = assembleAll();
const A9 = PROMPTS.get('A9') as AssembledPrompt;
const A3 = PROMPTS.get('A3') as AssembledPrompt;
const A9_FILE = A9.sources[0]?.path as string;
const A3_FILE = A3.sources[0]?.path as string;
const sha = (text: string) => createHash('sha256').update(text).digest('hex');

const lesson = (over: Partial<AgentRevision> = {}): AgentRevision => ({
  agent: 'A9',
  kind: 'lesson',
  scope: 'agent',
  scope_ref: null,
  rule: 'Nunca usar mais de um ponto de exclamação.',
  changes: [
    {
      path: A9_FILE,
      before: '',
      after: 'LESSON-MARKER: never use more than one exclamation mark.',
    },
  ],
  test_case: { input: 'Winback flow', must_not: 'Two exclamation marks', expected: 'At most one' },
  new_agent: null,
  feedback_id: null,
  owner_summary: 'O redator de e-mail usa no máximo um ponto de exclamação.',
  ...over,
});

const applied = (content: unknown, over: Partial<AppliedRevision> = {}): AppliedRevision => {
  const c = content as AgentRevision;
  return {
    id: uuidv7(),
    agent: c.agent ?? 'U01',
    scope: c.scope,
    scopeRef: c.scope_ref,
    contentHash: sha(JSON.stringify(content)),
    content,
    ...over,
  };
};

const NO_TASK = { productId: null, category: null };
const noFiles = () => null;

describe('composePrompt: a camada sobre a base (função pura)', () => {
  it('sem revisões o prompt é a base, e a versão é o hash do lock (ADR-024 continua valendo)', () => {
    const composed = composePrompt(A9, [], NO_TASK, noFiles);
    expect(composed.text).toBe(A9.text);
    expect(composed.hash).toBe(A9.hash);
    expect(composed.hash).toBe(readLock().agents.A9?.hash);
    expect(composed.layerHash).toBeNull();
  });

  it('uma lição aplicada muda o texto; a versão é o hash da base mais o da camada', () => {
    const rev = applied(lesson());
    const composed = composePrompt(A9, [rev], NO_TASK, noFiles);
    expect(composed.text).toContain('LESSON-MARKER');
    expect(A9.text).not.toContain('LESSON-MARKER');
    expect(composed.baseHash).toBe(A9.hash);
    expect(composed.layerHash).toBe(sha(`${rev.id}:${rev.contentHash}`));
    expect(composed.hash).toBe(sha(`base:${A9.hash}\nlayer:${composed.layerHash}`));
    expect(composed.revisions).toEqual([rev.id]);
    // O resto da montagem é o mesmo: preâmbulo, skills e conhecimento na mesma ordem.
    expect(composed.skills).toEqual(A9.skills);
    expect(composed.knowledge).toEqual(A9.knowledge);
    expect(composed.text.startsWith(A9.text.slice(0, 200))).toBe(true);
  });

  it('troca um trecho exato de um arquivo de conhecimento do prompt', () => {
    const voice = A9.sources.find((s) => s.path === 'knowledge/brand/voice.md');
    const excerpt = voice?.text.split('\n').find((l) => l.trim().length > 20) as string;
    const rev = applied(
      lesson({
        changes: [{ path: 'knowledge/brand/voice.md', before: excerpt, after: 'VOICE-REPLACED' }],
      }),
    );
    const composed = composePrompt(A9, [rev], NO_TASK, noFiles);
    expect(composed.text).toContain('VOICE-REPLACED');
    expect(composed.text).not.toContain(excerpt);
  });

  it('a mesma revisão nunca se espalha: escopo agent só no agente; all em todo agente que carrega o arquivo', () => {
    const own = applied(lesson());
    expect(composePrompt(A3, [own], NO_TASK, noFiles).text).toBe(A3.text);

    const shared = applied(
      lesson({
        scope: 'all',
        changes: [{ path: 'knowledge/brand/voice.md', before: '', after: 'ALL-MARKER' }],
      }),
    );
    expect(composePrompt(A3, [shared], NO_TASK, noFiles).text).toContain('ALL-MARKER');
    expect(composePrompt(A9, [shared], NO_TASK, noFiles).text).toContain('ALL-MARKER');
  });

  it('escopo product só vale na tarefa daquele produto; category só na categoria', () => {
    const productId = uuidv7();
    const forProduct = applied(
      lesson({
        agent: 'A3',
        scope: 'product',
        scope_ref: productId,
        changes: [{ path: A3_FILE, before: '', after: 'PRODUCT-MARKER' }],
      }),
    );
    const forCategory = applied(
      lesson({
        agent: 'A3',
        scope: 'category',
        scope_ref: 'kitchen',
        changes: [{ path: A3_FILE, before: '', after: 'CATEGORY-MARKER' }],
      }),
    );
    const both = [forProduct, forCategory];
    const other = composePrompt(
      A3,
      both,
      { productId: uuidv7(), category: 'home-organization' },
      noFiles,
    );
    expect(other.text).toBe(A3.text);
    const mine = composePrompt(A3, both, { productId, category: 'kitchen' }, noFiles);
    expect(mine.text).toContain('PRODUCT-MARKER');
    expect(mine.text).toContain('CATEGORY-MARKER');
    expect(composePrompt(A3, both, NO_TASK, noFiles).text).toBe(A3.text);
  });

  it('o arquivo da categoria (servido por ferramenta, fora do prompt) sai revisado em `files` e entra no hash', () => {
    const rev = applied(
      lesson({
        agent: 'A3',
        scope: 'category',
        scope_ref: 'kitchen',
        changes: [{ path: 'knowledge/categories/kitchen.md', before: '', after: 'KITCHEN-MARKER' }],
      }),
    );
    const composed = composePrompt(A3, [rev], { productId: null, category: 'kitchen' }, (path) =>
      path === 'knowledge/categories/kitchen.md' ? '# Kitchen\n\nBase rules.\n' : null,
    );
    expect(composed.files.get('knowledge/categories/kitchen.md')).toBe(
      '# Kitchen\n\nBase rules.\n\nKITCHEN-MARKER',
    );
    expect(composed.text).toBe(A3.text); // o prompt em si não muda
    expect(composed.hash).not.toBe(A3.hash); // mas a versão muda: o conhecimento que o agente recebe mudou
  });

  it('desfazer é a revisão inversa: o texto volta ao da base (a versão registra que houve camada)', () => {
    const marker = 'UNDO-MARKER line';
    const forward = applied(lesson({ changes: [{ path: A9_FILE, before: '', after: marker }] }));
    const inverse = applied(
      lesson({
        kind: 'edit',
        rule: null,
        test_case: null,
        changes: [{ path: A9_FILE, before: `\n\n${marker}`, after: '' }],
      }),
    );
    const composed = composePrompt(A9, [forward, inverse], NO_TASK, noFiles);
    expect(composed.text).toBe(A9.text);
    expect(composed.revisions).toEqual([forward.id, inverse.id]);
  });

  it('o trecho que não aparece exatamente uma vez pula a revisão INTEIRA (nada pela metade); as outras seguem', () => {
    const broken = applied(
      lesson({
        changes: [
          { path: A9_FILE, before: '', after: 'HALF-MARKER' },
          { path: A9_FILE, before: 'este trecho não existe no arquivo', after: 'x' },
        ],
      }),
    );
    const good = applied(lesson());
    const composed = composePrompt(A9, [broken, good], NO_TASK, noFiles);
    expect(composed.text).not.toContain('HALF-MARKER');
    expect(composed.text).toContain('LESSON-MARKER');
    expect(composed.skipped).toEqual([
      { revisionId: broken.id, reason: expect.stringMatching(/before/) },
    ]);
  });

  it('defesa em profundidade: conteúdo que o contrato recusa não entra, mesmo que esteja no banco', () => {
    const smuggled = [
      // campos que mudariam o agente: o contrato estrito recusa
      { ...lesson(), tools: ['Write', 'Bash'] },
      { ...lesson(), model: 'opus', max_turns: 60 },
      { ...lesson(), max_budget_micros: 50_000_000 },
      { ...lesson(), credentials: { SHOPIFY_TOKEN_WRITE: 'x' } },
      // texto que imita frontmatter ou parâmetro, ou cita credencial
      lesson({ changes: [{ path: A9_FILE, before: '', after: 'model: opus' }] }),
      lesson({ changes: [{ path: A9_FILE, before: '', after: 'tools: [Write]' }] }),
      lesson({ changes: [{ path: A9_FILE, before: '', after: 'Use SHOPIFY_TOKEN_WRITE.' }] }),
      // caminho proibido (política, parâmetros, regras)
      lesson({ changes: [{ path: 'knowledge/ops/limits.yaml', before: '', after: 'x' }] }),
      lesson({
        changes: [{ path: 'knowledge/policies/POL-BUDGET-001.yaml', before: '', after: 'x' }],
      }),
      lesson({ changes: [{ path: 'docs/rules/INVARIANTS.yaml', before: '', after: 'x' }] }),
    ].map((c) => applied(c));
    const composed = composePrompt(A9, smuggled, NO_TASK, () => 'arquivo');
    expect(composed.text).toBe(A9.text);
    expect(composed.hash).toBe(A9.hash);
    expect(composed.skipped).toHaveLength(smuggled.length);
  });

  it('criar e desativar não mudam o texto de um agente existente (são do estúdio, T-1109)', () => {
    const disable = applied({
      ...lesson(),
      kind: 'disable',
      rule: null,
      test_case: null,
      changes: [],
    });
    expect(composePrompt(A9, [disable], NO_TASK, noFiles).text).toBe(A9.text);
  });
});

// --- No banco e no runtime ----------------------------------------------------------------------------------------

/** Um runner que guarda o pedido (o que o modelo receberia) e responde com o roteiro do modo falso. */
class CapturingRunner implements AgentRunner {
  readonly mode = 'fake' as const;
  readonly specs: AgentRunSpec[] = [];
  readonly #inner = new FakeAgentRunner({ clock: () => NOW });
  run(spec: AgentRunSpec): Promise<RunOutcome> {
    this.specs.push(spec);
    return this.#inner.run(spec);
  }
}

let rig: AgentRig;
beforeAll(async () => {
  rig = await createAgentRig();
});
afterAll(async () => {
  await rig.close();
});

async function propose(content: AgentRevision): Promise<string> {
  const id = uuidv7();
  await rig.agents.query(
    `INSERT INTO agent_revisions (id, agent, kind, scope, scope_ref, paths, content, content_hash)
     VALUES ($1, $2, $3, $4, $5, $6, $7::jsonb, $8)`,
    [
      id,
      content.agent,
      content.kind,
      content.scope,
      content.scope_ref,
      content.changes.map((c) => c.path),
      JSON.stringify(content),
      sha(JSON.stringify(content)),
    ],
  );
  return id;
}

async function decide(revisionId: string, decision: 'applied' | 'rejected'): Promise<void> {
  await rig.api.query(
    `INSERT INTO agent_revision_decisions (id, revision_id, decision, reason, channel) VALUES ($1, $2, $3, 'owner', 'jarvis')`,
    [uuidv7(), revisionId, decision],
  );
}

describe('readAppliedRevisions: só o que o dono aplicou entra na camada', () => {
  it('proposta e rejeitada ficam de fora; aplicada entra, na ordem da aplicação', async () => {
    const mk = (after: string) =>
      lesson({
        agent: 'A7',
        changes: [{ path: '.claude/agents/a7-ads-strategist.md', before: '', after }],
      });
    const proposed = await propose(mk('PROPOSED'));
    const rejected = await propose(mk('REJECTED'));
    const first = await propose(mk('FIRST'));
    const second = await propose(mk('SECOND'));
    await decide(rejected, 'rejected');
    await decide(second, 'applied');
    await decide(first, 'applied');
    const layer = await readAppliedRevisions(rig.agents, 'A7');
    expect(layer.map((r) => r.id)).toEqual([second, first]);
    expect(layer.map((r) => r.id)).not.toContain(proposed);

    const composed = await new PromptOverlay({ mode: 'on' }).compose(
      rig.agents,
      PROMPTS.get('A7') as AssembledPrompt,
      { productId: null },
    );
    expect(composed.text).toContain('SECOND');
    expect(composed.text).toContain('FIRST');
    expect(composed.text).not.toContain('PROPOSED');
    expect(composed.text).not.toContain('REJECTED');
    expect(composed.text.indexOf('SECOND')).toBeLessThan(composed.text.indexOf('FIRST'));
  });

  it('a categoria do produto vem do catálogo, resolvida como a ferramenta a resolve', async () => {
    const productId = await seedProduct(rig, { category: 'Kitchen' });
    await decide(
      await propose(
        lesson({
          agent: 'A3',
          scope: 'category',
          scope_ref: 'kitchen',
          changes: [{ path: A3_FILE, before: '', after: 'KITCHEN-ONLY' }],
        }),
      ),
      'applied',
    );
    const overlay = new PromptOverlay({ mode: 'on' });
    expect((await overlay.compose(rig.agents, A3, { productId })).text).toContain('KITCHEN-ONLY');
    const other = await seedProduct(rig, { category: 'Home organization' });
    expect((await overlay.compose(rig.agents, A3, { productId: other })).text).toBe(A3.text);
  });
});

describe('o arquivo da categoria revisado chega ao agente pela ferramenta', () => {
  it('get_category_rules devolve o texto da camada quando há; sem camada, o do disco', async () => {
    const productId = await seedProduct(rig, { category: 'Kitchen' });
    const call = async (overlayFiles?: ReadonlyMap<string, string>) => {
      const ctx = toolContext(rig, productId, overlayFiles ? { overlayFiles } : {});
      const tool = policyTools(ctx).find((t) => t.name === 'get_category_rules');
      return (await tool?.run({ category: 'Kitchen' })) as { text: string };
    };
    expect((await call()).text).not.toContain('KITCHEN-TOOL-MARKER');
    const revised = new Map([['knowledge/categories/kitchen.md', 'KITCHEN-TOOL-MARKER']]);
    expect((await call(revised)).text).toBe('KITCHEN-TOOL-MARKER');
  });
});

describe('o runtime grava a versão composta e a camada nunca muda o resto da tarefa', () => {
  const runtime = (runner: AgentRunner, overlay: PromptOverlay | null) =>
    new AgentRuntime({
      pool: rig.agents,
      runner,
      fetcher: new FixturePageFetcher(undefined, () => NOW),
      prompts: PROMPTS,
      overlay,
      settings: DEFAULT_AGENT_SETTINGS,
      clock: () => NOW,
      logger: captureLogger(),
    });

  const taskOf = async (requestId: string) =>
    (
      await rig.admin.query<{
        prompt_version: string;
        model: string;
        input: Record<string, unknown>;
      }>(
        `SELECT prompt_version, model, input FROM agent_tasks WHERE agent = 'A9' AND input->'job'->>'requestId' = $1`,
        [requestId],
      )
    ).rows[0];

  let revisionId = '';
  beforeAll(async () => {
    revisionId = await propose(lesson());
    await decide(revisionId, 'applied');
  });

  it('com a camada: o prompt traz a lição e prompt_version é o hash composto', async () => {
    const runner = new CapturingRunner();
    const requestId = uuidv7();
    const result = await runtime(runner, new PromptOverlay({ mode: 'on' })).runRetentionDraft({
      flow: 'winback',
      requestId,
    });
    expect(result).toMatchObject({ kind: 'finished', status: 'succeeded' });
    const spec = runner.specs[0] as AgentRunSpec;
    expect(spec.systemPrompt).toContain('LESSON-MARKER');
    const task = await taskOf(requestId);
    const layerHash = sha(`${revisionId}:${sha(JSON.stringify(lesson()))}`);
    expect(task?.prompt_version).toBe(sha(`base:${A9.hash}\nlayer:${layerHash}`));
    expect(spec.promptVersion).toBe(task?.prompt_version);
    expect(task?.input.prompt).toEqual({
      base: A9.hash,
      layer: layerHash,
      revisions: [revisionId],
    });
  });

  it('AGENT_OVERLAY=off: só a base, mesmo com revisão aplicada no banco', async () => {
    const runner = new CapturingRunner();
    const requestId = uuidv7();
    await runtime(runner, new PromptOverlay({ mode: 'off' })).runRetentionDraft({
      flow: 'winback',
      requestId,
    });
    expect(runner.specs[0]?.systemPrompt).toBe(A9.text);
    const task = await taskOf(requestId);
    expect(task?.prompt_version).toBe(A9.hash);
    expect(task?.input).not.toHaveProperty('prompt');
  });

  it('modelo, turnos, teto, prazo, ferramentas e esquema de saída são os mesmos com e sem a camada', async () => {
    const withLayer = new CapturingRunner();
    const without = new CapturingRunner();
    await runtime(withLayer, new PromptOverlay({ mode: 'on' })).runRetentionDraft({
      flow: 'winback',
      requestId: uuidv7(),
    });
    await runtime(without, null).runRetentionDraft({ flow: 'winback', requestId: uuidv7() });
    const a = withLayer.specs[0] as AgentRunSpec;
    const b = without.specs[0] as AgentRunSpec;
    expect(a.systemPrompt).not.toBe(b.systemPrompt); // a camada estava lá
    const settingsOf = (s: AgentRunSpec) => ({
      agent: s.agent,
      model: s.model,
      maxTurns: s.maxTurns,
      maxBudgetMicros: s.maxBudgetMicros,
      timeoutMs: s.timeoutMs,
      builtinTools: s.builtinTools,
      tools: s.toolbox.tools.map((t) => t.name),
      outputSchema: s.outputSchema,
    });
    expect(settingsOf(a)).toEqual(settingsOf(b));
    expect(settingsOf(a)).toMatchObject({
      model: DEFAULT_AGENT_SETTINGS.A9.model,
      maxTurns: DEFAULT_AGENT_SETTINGS.A9.maxTurns,
      maxBudgetMicros: DEFAULT_AGENT_SETTINGS.A9.maxBudgetMicros,
      builtinTools: [],
    });
    // O pedido ao runner não tem canal para credencial: as chaves são as mesmas, sem nada a mais.
    expect(Object.keys(a).sort()).toEqual(Object.keys(b).sort());
  });

  it('sem carregador (processo antigo, teste) é o mesmo que a camada desligada', () => {
    expect(baseOnly(A9)).toMatchObject({
      text: A9.text,
      hash: A9.hash,
      layerHash: null,
      revisions: [],
    });
  });
});

describe('AGENT_OVERLAY é configuração', () => {
  const base = { DATABASE_URL: 'postgres://agents_rw:senha-longa-o-bastante@postgres:5432/homefy' };

  it('padrão on; off desliga; outro valor derruba o boot', () => {
    expect(loadAgentsConfig(base).agentOverlay).toBe('on');
    expect(loadAgentsConfig({ ...base, AGENT_OVERLAY: 'off' }).agentOverlay).toBe('off');
    expect(() => loadAgentsConfig({ ...base, AGENT_OVERLAY: 'maybe' })).toThrow(ConfigError);
  });
});
