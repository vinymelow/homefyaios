/**
 * `SdkAgentRunner` contra um `query()` falso que imita o fluxo de mensagens do Claude Agent SDK (ADR-034): prova o isolamento
 * que o runtime promete (ambiente mínimo, sem ferramenta nativa, sem settings, ferramentas fora da lista negadas), o mapeamento
 * dos resultados (§8.1) e o tempo limite. O modelo de verdade só entra com a chave da Anthropic (T-214).
 */
import { describe, expect, it } from 'vitest';
import { z } from 'zod';
import { EMPTY_USAGE, type AgentRunSpec, type AgentTool } from '../../src/agents/runner';
import {
  MAX_TOOL_OUTPUT_CHARS,
  MCP_PREFIX,
  SdkAgentRunner,
  loadSdk,
  mapResult,
  wrapTool,
  type SdkMessage,
  type SdkModule,
  type SdkOptions,
} from '../../src/agents/runner.sdk';
import { captureLogger } from '../helpers';

const echo: AgentTool = {
  name: 'echo',
  description: 'devolve o que recebeu',
  shape: { text: z.string() },
  run: async (args) => ({ echoed: args.text }),
};

function spec(over: Partial<AgentRunSpec> = {}, tools: AgentTool[] = [echo]): AgentRunSpec {
  return {
    agent: 'A1',
    model: 'sonnet',
    systemPrompt: 'PROMPT',
    promptVersion: 'a'.repeat(64),
    taskPrompt: '{"task":"t","input":{}}',
    input: {},
    outputSchema: { type: 'object' },
    maxTurns: 12,
    maxBudgetMicros: 400_000,
    timeoutMs: 5_000,
    builtinTools: [],
    toolbox: {
      tools,
      call: async (name, args) => {
        const tool = tools.find((t) => t.name === name);
        if (!tool) throw new Error(`ferramenta ${name} não existe`);
        return tool.run(args ?? {});
      },
    },
    signal: new AbortController().signal,
    ...over,
  };
}

const RESULT: SdkMessage = {
  type: 'result',
  subtype: 'success',
  is_error: false,
  num_turns: 3,
  total_cost_usd: 0.0845,
  duration_ms: 4_200,
  session_id: 'sess-1',
  structured_output: { ok: true },
  modelUsage: {
    'claude-sonnet': {
      inputTokens: 1_000,
      outputTokens: 200,
      cacheReadInputTokens: 500,
      cacheCreationInputTokens: 50,
    },
    'claude-haiku': { inputTokens: 10, outputTokens: 5 },
  },
};

interface Rig {
  sdk: SdkModule;
  captured: { prompt?: string; options?: SdkOptions; closed: number };
  servers: {
    name: string;
    tools: { name: string; handler: (a: Record<string, unknown>) => Promise<unknown> }[];
  }[];
}

function fakeSdk(messages: () => AsyncGenerator<SdkMessage>): Rig {
  const captured: Rig['captured'] = { closed: 0 };
  const servers: Rig['servers'] = [];
  const sdk: SdkModule = {
    query({ prompt, options }) {
      captured.prompt = prompt;
      captured.options = options;
      const stream = messages();
      return Object.assign(stream, {
        close: () => {
          captured.closed += 1;
        },
      });
    },
    createSdkMcpServer: ({ name, tools }) => {
      const server = { name, tools: tools as Rig['servers'][number]['tools'] };
      servers.push(server);
      return server;
    },
    tool: (name, description, shape, handler) => ({ name, description, shape, handler }),
  };
  return { sdk, captured, servers };
}

async function* ok(): AsyncGenerator<SdkMessage> {
  yield { type: 'assistant' };
  yield RESULT;
}

/** O texto de um bloco de resposta de ferramenta (o bloco pode ser imagem, ADR-068). */
const textOf = (block: { type: string; text?: string } | undefined): string | undefined =>
  block?.type === 'text' ? block.text : undefined;

describe('o isolamento do agente (§8.1, INV-001)', () => {
  const rig = fakeSdk(ok);
  const runner = new SdkAgentRunner({
    sdk: rig.sdk,
    apiKey: 'sk-ant-teste',
    path: '/usr/bin',
    home: '/tmp/agent',
  });
  const options = runner.buildOptions(spec({ builtinTools: ['WebSearch'] }), new AbortController());

  it('o ambiente do subprocesso é SÓ PATH, HOME e a chave da Anthropic (o SDK não herda process.env)', () => {
    expect(options.env).toEqual({
      PATH: '/usr/bin',
      HOME: '/tmp/agent',
      ANTHROPIC_API_KEY: 'sk-ant-teste',
    });
    expect(Object.keys(options.env).some((k) => k.endsWith('_WRITE'))).toBe(false);
  });

  it('sem ferramenta nativa além das liberadas, sem settings do disco, sem servidor MCP de fora, sem perguntar a ninguém', () => {
    expect(options).toMatchObject({
      tools: ['WebSearch'],
      settingSources: [],
      strictMcpConfig: true,
      permissionMode: 'dontAsk',
      permissionPrompts: 'none',
      persistSession: false,
      model: 'sonnet',
      maxTurns: 12,
      systemPrompt: 'PROMPT',
      outputFormat: { type: 'json_schema', schema: { type: 'object' } },
    });
    expect(Object.keys(options.mcpServers)).toEqual(['alfred']);
    expect(options.allowedTools.sort()).toEqual(['WebSearch', `${MCP_PREFIX}echo`]);
  });

  it('o teto em dólares sai dos micro-dólares só na fronteira com o SDK', () => {
    expect(options.maxBudgetUsd).toBe(0.4);
    expect(
      runner.buildOptions(spec({ maxBudgetMicros: 600_000 }), new AbortController()).maxBudgetUsd,
    ).toBe(0.6);
  });

  it('o hook PreToolUse libera a ferramenta da lista e NEGA qualquer outra, até com nome parecido', async () => {
    const seen: { tool: string; allowed: boolean }[] = [];
    const watched = new SdkAgentRunner({
      sdk: rig.sdk,
      apiKey: 'k',
      onToolCall: (c) => seen.push(c),
    });
    const hook = watched.buildOptions(spec(), new AbortController()).hooks.PreToolUse[0]?.hooks[0];
    expect(await hook?.({ hook_event_name: 'PreToolUse', tool_name: `${MCP_PREFIX}echo` })).toEqual(
      {},
    );
    for (const name of [
      'Bash',
      'Write',
      'WebFetch',
      'mcp__alfred__echo2',
      'mcp__outro__echo',
      'mcp__alfred__',
      '',
    ]) {
      const out = (await hook?.({ hook_event_name: 'PreToolUse', tool_name: name })) as {
        hookSpecificOutput: { permissionDecision: string; permissionDecisionReason: string };
      };
      expect(out.hookSpecificOutput.permissionDecision, name).toBe('deny');
      expect(out.hookSpecificOutput.permissionDecisionReason).toContain('não está na lista');
    }
    expect(await hook?.({ hook_event_name: 'PreToolUse' })).toMatchObject({
      hookSpecificOutput: { permissionDecision: 'deny' },
    });
    expect(seen.filter((c) => c.allowed)).toHaveLength(1);
    expect(seen.filter((c) => !c.allowed)).toHaveLength(8);
  });

  it('as ferramentas viram um servidor MCP em processo com os nomes e os argumentos delas', () => {
    expect(rig.servers.at(-1)?.name).toBe('alfred');
    expect(rig.servers.at(-1)?.tools.map((t) => t.name)).toEqual(['echo']);
  });
});

describe('run: o fluxo de mensagens vira um resultado', () => {
  it('sucesso: saída estruturada, custo em micro-dólares, tokens (com cache) e a sessão', async () => {
    const rig = fakeSdk(ok);
    const runner = new SdkAgentRunner({ sdk: rig.sdk, apiKey: 'k' });
    const out = await runner.run(spec());
    expect(out).toEqual({
      status: 'success',
      output: { ok: true },
      usage: {
        costUsdMicros: 84_500,
        numTurns: 3,
        inputTokens: 1_560,
        outputTokens: 205,
        durationMs: 4_200,
        sdkSessionId: 'sess-1',
      },
    });
    expect(rig.captured.prompt).toBe('{"task":"t","input":{}}');
    expect(rig.captured.closed).toBe(1); // o subprocesso é encerrado sempre
  });

  it.each([
    ['error_max_structured_output_retries', 'invalid_output'],
    ['error_max_budget_usd', 'budget_exceeded'],
    ['error_max_turns', 'error'],
    ['error_during_execution', 'error'],
    ['algo_novo', 'error'],
  ] as const)('subtipo %s → %s', (subtype, status) => {
    const out = mapResult(
      { ...RESULT, subtype, is_error: true, errors: ['detalhe 1', 'detalhe 2'] },
      Date.now(),
    );
    expect(out.status).toBe(status);
    expect((out as { message: string }).message).toContain('detalhe 1; detalhe 2');
    expect(out.usage.costUsdMicros).toBe(84_500); // o que gastou até falhar também é gravado
  });

  it('sem detalhe, cada erro ganha uma mensagem própria', () => {
    for (const subtype of [
      'error_max_structured_output_retries',
      'error_max_budget_usd',
      'error_max_turns',
      'error_during_execution',
    ]) {
      const out = mapResult({ ...RESULT, subtype, errors: undefined }, Date.now());
      expect((out as { message: string }).message.length).toBeGreaterThan(10);
    }
  });

  it('sucesso sem saída estruturada é saída inválida; sucesso marcado como erro de API é erro', () => {
    expect(mapResult({ ...RESULT, structured_output: undefined }, Date.now()).status).toBe(
      'invalid_output',
    );
    expect(mapResult({ ...RESULT, structured_output: null }, Date.now()).status).toBe(
      'invalid_output',
    );
    expect(
      mapResult({ ...RESULT, is_error: true, result: 'overloaded' }, Date.now()),
    ).toMatchObject({
      status: 'error',
      message: 'overloaded',
    });
    expect(mapResult({ ...RESULT, is_error: true, result: undefined }, Date.now())).toMatchObject({
      message: 'erro da API',
    });
  });

  it('sem mensagem de resultado é erro, com custo zero', () => {
    const out = mapResult(undefined, Date.now());
    expect(out).toMatchObject({ status: 'error', usage: { costUsdMicros: 0, numTurns: 0 } });
  });

  it('custo inválido (NaN, negativo, texto) vira zero, nunca um número quebrado (INV-010)', () => {
    for (const bad of [Number.NaN, -1, Number.POSITIVE_INFINITY, '0.5', null]) {
      expect(mapResult({ ...RESULT, total_cost_usd: bad }, Date.now()).usage.costUsdMicros).toBe(0);
    }
    const sparse = mapResult(
      { type: 'result', subtype: 'success', structured_output: {} },
      Date.now(),
    );
    expect(sparse.usage).toMatchObject({ numTurns: 0, inputTokens: 0, sdkSessionId: null });
  });

  it('exceção do SDK vira erro com a mensagem (e o custo parcial, se houve resultado)', async () => {
    const rig = fakeSdk(async function* () {
      yield { type: 'assistant' };
      throw new Error('529 overloaded');
    });
    const out = await new SdkAgentRunner({ sdk: rig.sdk, apiKey: 'k' }).run(spec());
    expect(out).toMatchObject({
      status: 'error',
      message: '529 overloaded',
      usage: { ...EMPTY_USAGE, durationMs: expect.any(Number) },
    });
    expect(rig.captured.closed).toBe(1);
    const odd = fakeSdk(async function* () {
      yield { type: 'assistant' };
      throw 'texto solto';
    });
    expect(await new SdkAgentRunner({ sdk: odd.sdk, apiKey: 'k' }).run(spec())).toMatchObject({
      message: 'erro desconhecido do SDK',
    });
  });

  it('tempo esgotado: aborta a tarefa e diz o limite', async () => {
    const rig = fakeSdk(async function* () {
      await new Promise((resolve) => setTimeout(resolve, 5_000));
      yield RESULT;
    });
    const runner = new SdkAgentRunner({ sdk: rig.sdk, apiKey: 'k' });
    const started = Date.now();
    // O `query` falso não olha o AbortController: quem derruba a tarefa é o SDK real. Aqui provamos que o runner o aciona.
    const aborted = new Promise<void>((resolve) => {
      const original = rig.sdk.query.bind(rig.sdk);
      rig.sdk.query = (params) => {
        params.options.abortController.signal.addEventListener('abort', () => resolve());
        const stream = original(params);
        return Object.assign(
          (async function* () {
            yield* []; // nunca entrega mensagem: só espera o aborto e falha
            await aborted;
            throw new Error('abortado pelo SDK');
          })(),
          { close: stream.close },
        );
      };
    });
    const out = await runner.run(spec({ timeoutMs: 100 }));
    expect(out).toMatchObject({ status: 'error', message: 'tempo esgotado (0 s)' });
    expect(Date.now() - started).toBeLessThan(3_000);
  });

  it('cancelamento de fora (desligamento do processo) vira "tarefa cancelada"', async () => {
    const outer = new AbortController();
    const rig = fakeSdk(async function* () {
      yield* []; // nunca entrega mensagem: espera e falha como o SDK abortado
      await new Promise((resolve) => setTimeout(resolve, 20));
      throw new Error('abortado');
    });
    const runner = new SdkAgentRunner({ sdk: rig.sdk, apiKey: 'k' });
    const pending = runner.run(spec({ signal: outer.signal, timeoutMs: 60_000 }));
    outer.abort();
    expect(await pending).toMatchObject({ status: 'error', message: 'tarefa cancelada' });

    const already = new AbortController();
    already.abort();
    expect(await runner.run(spec({ signal: already.signal }))).toMatchObject({
      message: 'tarefa cancelada',
    });
  });
});

describe('a ferramenta embrulhada para o SDK', () => {
  it('devolve JSON como texto; erro vira resposta de erro (a tarefa continua)', async () => {
    const log = captureLogger();
    expect(await wrapTool(echo, log)({ text: 'oi' })).toEqual({
      content: [{ type: 'text', text: '{"echoed":"oi"}' }],
    });
    const failing: AgentTool = {
      ...echo,
      name: 'quebra',
      run: async () => {
        throw new Error('banco fora');
      },
    };
    expect(await wrapTool(failing, log)({})).toEqual({
      content: [{ type: 'text', text: '{"error":"banco fora"}' }],
      isError: true,
    });
    const weird: AgentTool = {
      ...echo,
      run: async () => {
        throw 'sem Error';
      },
    };
    expect(textOf((await wrapTool(weird, log)({})).content[0])).toContain('erro desconhecido');
    expect(log.entries.filter((e) => e.level === 'warn')).toHaveLength(2);
  });

  it('corta respostas enormes e avisa o modelo', async () => {
    const big: AgentTool = {
      ...echo,
      run: async () => ({ blob: 'x'.repeat(MAX_TOOL_OUTPUT_CHARS * 2) }),
    };
    const text = textOf((await wrapTool(big, captureLogger())({})).content[0]) ?? '';
    expect(text.length).toBeLessThan(MAX_TOOL_OUTPUT_CHARS + 200);
    expect(text).toContain('cortado');
    const nothing: AgentTool = { ...echo, run: async () => undefined };
    expect(textOf((await wrapTool(nothing, captureLogger())({})).content[0])).toBe('null');
  });
});

describe('carregar o SDK', () => {
  // Até a G-200 este teste afirmava o contrário ("o SDK não existe aqui"): era o defeito escrito como regra, e por isso nenhuma imagem o tinha.
  it('o SDK é dependência fixada do Alfred: carrega e traz o que o runner usa (G-200)', async () => {
    const sdk = await loadSdk();
    expect(typeof sdk.query).toBe('function');
    expect(typeof sdk.createSdkMcpServer).toBe('function');
  });
});
