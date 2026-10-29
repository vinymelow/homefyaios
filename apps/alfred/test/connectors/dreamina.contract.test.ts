/**
 * Contrato da Dreamina (M11, T-1110; ADR-050; INV-007): o adaptador de PRODUÇÃO (`DreaminaProvider`, `DreaminaSession`) contra a CLI FALSA,
 * que fala a mesma linha de comando e os mesmos envelopes da `dreamina-canvas` 1.2.0, e o que se fixa da CLI de verdade:
 *
 *   - o `schema` da 1.2.0 (`fixtures/dreamina/cli-1.2.0-contract.json`) tem cada flag que o adaptador passa e cada campo que ele lê;
 *   - o catálogo de modelos (`model-list-video.json`, lido em 29/10) bate com o que `video-providers.yaml` configura;
 *   - os erros de verdade capturados (`errors.json`) passam pelo envelope do adaptador e viram o motivo certo;
 *   - o fluxo de crédito: orçar → conferir com o máximo aprovado → confirmar com o teto → rodar com o `submitId` estável → consultar → baixar;
 *   - a retomada consulta pelo MESMO id e não reenvia às cegas; o token de crédito nunca aparece no diário da falsa (INV-008).
 *
 * Sem banco, sem rede e sem a conta do dono: nenhum teste aqui chama o binário de verdade (a sessão real desta máquina nunca é usada).
 */
import { createHash } from 'node:crypto';
import { existsSync, mkdtempSync, readFileSync, readdirSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { DREAMINA_CLI_VERSION } from '@homefy/contracts/dreamina';
import { describe, expect, it } from 'vitest';
import { loadVideoProviders } from '../../src/creatives/video-providers';
import { isVideoProviderError, VideoProviderError } from '../../src/connectors/video/errors';
import {
  fakeTransport,
  readFakeJournal,
  readFakeState,
} from '../../src/connectors/video/dreamina/fake/cli';
import {
  dreaminaIds,
  NODE_ID,
  parseJobRef,
  stableNodeId,
  stableUuid,
} from '../../src/connectors/video/dreamina/ids';
import { refToken } from '../../src/connectors/video/dreamina/prompt';
import {
  AuthAccountData,
  AuthLoginData,
  CliEnvelope,
  NodeConfirmData,
  NodeQuoteData,
  NodeRunData,
  OperationData,
  ResourceDownloadData,
} from '../../src/connectors/video/dreamina/schemas';
import {
  DreaminaProvider,
  operationState,
  safeTitle,
} from '../../src/connectors/video/dreamina/writer';
import {
  cliEnvironment,
  DreaminaCli,
  type CliTransport,
} from '../../src/connectors/video/dreamina/writer-cli';
import {
  accountView,
  DreaminaSession,
  parseCredits,
} from '../../src/connectors/video/dreamina/writer-session';
import type { VideoJob } from '../../src/connectors/video/types';

const here = (path: string): string => fileURLToPath(new URL(path, import.meta.url));
const fixture = <T>(name: string): T =>
  JSON.parse(readFileSync(here(`../fixtures/dreamina/${name}`), 'utf8')) as T;
const catalog = loadVideoProviders(here('../../../../knowledge/ops/video-providers.yaml'));
const CONFIG = catalog.get('dreamina');
const PRICE = CONFIG.credits?.usd_micros_per_credit as number;
const FAKE_SCRIPT = here('../../src/main.fake-dreamina.ts');

interface Contract {
  version: string;
  globalFlags: string[];
  commands: Record<
    string,
    { flags: Record<string, { type: string }>; arguments: string[]; data: string[] }
  >;
}
const CONTRACT = fixture<Contract>('cli-1.2.0-contract.json');

interface Bench {
  home: string;
  provider: DreaminaProvider;
  session: DreaminaSession;
  journal(): { command: string; args: string[] }[];
}

function bench(
  env: Record<string, string> = {},
  transportOverride?: (t: CliTransport) => CliTransport,
): Bench {
  const home = mkdtempSync(join(tmpdir(), 'dreamina-contract-'));
  const stateDir = join(home, 'state');
  const base = fakeTransport({
    DREAMINA_CANVAS_STATE_DIR: stateDir,
    DREAMINA_FAKE_APPROVE_MS: '0',
    ...env,
  });
  const transport: CliTransport = transportOverride ? transportOverride(base) : base;
  const cli = new DreaminaCli(
    { mode: 'fake', command: FAKE_SCRIPT, home, stateDir, timeoutMs: 10_000 },
    { transport },
  );
  return {
    home,
    provider: new DreaminaProvider({ config: CONFIG, cli }),
    session: new DreaminaSession(cli),
    journal: () => readFakeJournal(stateDir),
  };
}

async function connect(b: Bench): Promise<void> {
  const start = await b.session.login(false);
  if (start.kind !== 'challenge') throw new Error('sem desafio');
  expect(await b.session.wait(start.challenge, 5)).toEqual({ ok: true });
}

const job = (overrides: Partial<VideoJob> = {}): VideoJob => ({
  clientRef: 'hfy-0199aa00-1111-7222-8333-444455556666',
  prompt: `10 s vertical ad. References: ${refToken(1)} is the product. Shot 1 shows ${refToken(2)} close.`,
  negativePrompt: null,
  seconds: 10,
  aspect: '9:16',
  images: [
    'https://cdn.shopify.com/s/files/product-front.jpg',
    'https://cdn.shopify.com/s/files/product-led.jpg',
  ],
  maxUsdMicros: CONFIG.price_per_second_usd_micros * 10,
  title: 'Pedify c1 h1 v1',
  ...overrides,
});

describe('a CLI fixada (schema da 1.2.0): cada flag que o adaptador passa e cada campo que ele lê existem', () => {
  const USED: Record<string, { flags: string[]; args?: string[]; reads: string[] }> = {
    version: { flags: [], reads: ['version'] },
    'auth login': {
      flags: ['force'],
      reads: [
        'status',
        'state?',
        'state.loggedIn',
        'challenge?',
        'challenge.deviceCode',
        'challenge.userCode',
        'challenge.verificationUri',
        'challenge.expiresAt?',
      ],
    },
    'auth wait': { flags: ['device-code', 'timeout'], reads: ['status', 'state.loggedIn'] },
    'auth status': { flags: [], reads: ['loggedIn'] },
    'auth account': {
      flags: [],
      reads: [
        'displayName?',
        'availableCredits?',
        'credits?',
        'credits.available',
        'credits.details?',
      ],
    },
    'auth logout': { flags: [], reads: ['loggedOut'] },
    'canvas create': {
      flags: ['project-id'],
      args: ['name'],
      reads: ['project', 'project.projectId'],
    },
    'resource upload': {
      flags: ['project-id', 'source-url', 'type', 'name', 'resource-id'],
      reads: ['resourceId'],
    },
    'node create video': {
      flags: [
        'project-id',
        'node-id',
        'update-id',
        'title',
        'mode',
        'model',
        'ratio',
        'resolution',
        'duration',
        'ref',
        'prompt',
      ],
      reads: ['node?', 'node.nodeId', 'mutation', 'mutation.action', 'mutation.savedDraftVersion'],
    },
    'node quote': {
      flags: ['project-id', 'node-id'],
      reads: ['items', 'items.nodeId', 'items.maxCredits?', 'items.error?', 'totalMaxCredits'],
    },
    'node confirm': {
      flags: ['project-id', 'node-id', 'credit-ceiling'],
      reads: ['creditConfirmationToken', 'creditCeiling'],
    },
    'node run': {
      flags: ['project-id', 'node-id', 'submit-id', 'credit-token'],
      reads: ['items', 'items.nodeId', 'items.submitId', 'items.state', 'items.error?'],
    },
    'operation status': {
      flags: ['project-id'],
      args: ['operation-ref'],
      reads: [
        'state',
        'resources',
        'resources.resourceId',
        'resources.state',
        'submission?',
        'submission.state',
        'submission.resubmittable',
      ],
    },
    'operation wait': {
      flags: ['project-id', 'timeout'],
      args: ['operation-ref'],
      reads: ['state', 'resources', 'resources.resourceId', 'resources.state'],
    },
    'resource download': {
      flags: ['project-id', 'output'],
      args: ['resource-id'],
      reads: ['resourceId', 'path', 'size', 'sha256'],
    },
  };

  it('a versão fixada no código é a do contrato', () => {
    expect(CONTRACT.version).toBe(DREAMINA_CLI_VERSION);
    expect(CONTRACT.globalFlags).toEqual(expect.arrayContaining(['format', 'non-interactive']));
  });

  it.each(Object.entries(USED))('%s', (command, used) => {
    const spec = CONTRACT.commands[command];
    expect(spec, `o comando ${command} sumiu da CLI`).toBeDefined();
    for (const flag of used.flags)
      expect(Object.keys(spec?.flags ?? {}), `--${flag}`).toContain(flag);
    for (const arg of used.args ?? []) expect(spec?.arguments).toContain(arg);
    for (const field of used.reads) expect(spec?.data, field).toContain(field);
  });
});

describe('o catálogo de modelos (`model list --type video`, 29/10) bate com a configuração', () => {
  interface Flag {
    flag: string;
    values?: string[];
    min?: number;
    max?: number;
    maxLength?: number;
  }
  const models = fixture<{
    data: { items: { model: string; modes: { name: string; flags: Flag[] }[] }[] };
  }>('model-list-video.json');
  const m2v = (model: string): Flag[] =>
    models.data.items.find((m) => m.model === model)?.modes.find((mode) => mode.name === 'm2v')
      ?.flags ?? [];

  it('Seedance 2.5 (o configurado): 4 a 30 s, 480p e 720p, prompt de até 15.000 caracteres', () => {
    const flags = m2v(String(CONFIG.options.model));
    const duration = flags.find((f) => f.flag === '--duration');
    expect([duration?.min, duration?.max]).toEqual([CONFIG.min_seconds, CONFIG.max_seconds]);
    expect(flags.find((f) => f.flag === '--resolution')?.values).toEqual(
      expect.arrayContaining(['480p', String(CONFIG.options.resolution)]),
    );
    expect(flags.find((f) => f.flag === '--prompt')?.maxLength).toBe(
      CONFIG.options.prompt_max_chars,
    );
    expect(flags.find((f) => f.flag === '--ratio')?.values).toContain('9:16');
  });

  it('Seedance 2.0 Fast (a alternativa documentada): 4 a 15 s, só 720p, prompt de 4.000', () => {
    const flags = m2v('seedance_2.0_fast');
    const duration = flags.find((f) => f.flag === '--duration');
    expect([duration?.min, duration?.max]).toEqual([4, 15]);
    expect(flags.find((f) => f.flag === '--resolution')?.values).toEqual(['720p']);
    expect(flags.find((f) => f.flag === '--prompt')?.maxLength).toBe(4000);
  });
});

describe('o envelope e os erros de verdade', () => {
  const errors = fixture<Record<string, { exitCode: number; body: unknown }>>('errors.json');

  it('os erros capturados da 1.2.0 passam pelo envelope; `auth status` deslogado também', () => {
    for (const name of [
      'authentication_required',
      'invalid_reference',
      'invalid_node_id',
      'auth_status_logged_out',
      'version',
    ]) {
      expect(CliEnvelope.safeParse(errors[name]?.body).success, name).toBe(true);
    }
  });

  it('a CLI sem login vira `unauthorized` (a frase não repete o texto da CLI, INV-004)', async () => {
    const real = errors.authentication_required as { exitCode: number; body: unknown };
    const b = bench(
      {},
      () => () => Promise.resolve({ stdout: JSON.stringify(real.body), exitCode: real.exitCode }),
    );
    const error = await b.provider.submit(job()).catch((e: unknown) => e);
    expect(isVideoProviderError(error) && error.reason).toBe('unauthorized');
    expect((error as Error).message).not.toMatch(/Authentication is required/);
  });

  it('saída que não é o JSON do contrato vira `bad_response`', async () => {
    const b = bench({}, () => () => Promise.resolve({ stdout: 'panic: boom', exitCode: 2 }));
    const error = await b.provider.submit(job()).catch((e: unknown) => e);
    expect(isVideoProviderError(error) && error.reason).toBe('bad_response');
  });

  it('o estado da CLI vira o do Alfred sem depender da caixa; o desconhecido é "rodando"', () => {
    expect(operationState('SUCCEEDED')).toBe('succeeded');
    expect(operationState('failed')).toBe('failed');
    expect(operationState('ACCEPTED')).toBe('running');
    expect(operationState('queued')).toBe('running');
  });
});

describe('ids estáveis (o mesmo vídeo é sempre a mesma operação, INV-003)', () => {
  it('formatos que a CLI 1.2.0 aceita (conferidos com --dry-run) e determinísticos', () => {
    const a = dreaminaIds('hfy-x', 2);
    expect(a).toEqual(dreaminaIds('hfy-x', 2));
    expect(a.nodeId).toMatch(NODE_ID);
    for (const id of [a.projectId, a.updateId, a.submitId, ...a.resourceIds]) {
      expect(id).toMatch(/^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/);
    }
    expect(new Set([a.projectId, a.updateId, a.submitId, ...a.resourceIds]).size).toBe(5);
    expect(dreaminaIds('hfy-y', 0).submitId).not.toBe(a.submitId);
    expect(stableNodeId('a')).not.toBe(stableNodeId('b'));
    expect(stableUuid('p', 'k')).not.toBe(stableUuid('q', 'k'));
  });

  it('o título vai sem os caracteres que a Dreamina recusa (`+` deu `service.2` em 28/10)', () => {
    expect(safeTitle('Pedify + Lima • c1/h2 v1')).toBe('Pedify Lima c1 h2 v1');
    expect(safeTitle('+++')).toBe('Homefy video');
  });
});

describe('o fluxo de crédito contra a CLI falsa', () => {
  it('orça, confere com o máximo aprovado, confirma COM o teto, roda com o submitId estável, consulta e baixa', async () => {
    const b = bench();
    await connect(b);
    const credits = 185 * 10;
    const { providerJobId } = await b.provider.submit(job());
    const ref = parseJobRef(providerJobId);
    const ids = dreaminaIds(job().clientRef, 2);
    expect(ref).toEqual({
      projectId: ids.projectId,
      nodeId: ids.nodeId,
      submitId: ids.submitId,
      credits,
    });

    const calls = b.journal().map((c) => c.command);
    expect(calls).toEqual([
      'auth login',
      'auth wait',
      'canvas create',
      'resource upload',
      'resource upload',
      'node create',
      'node quote',
      'node confirm',
      'node run',
    ]);
    const byCommand = (name: string) => b.journal().filter((c) => c.command === name);
    // As fotos reais vão por link (a Dreamina baixa), com o id estável de cada uma.
    expect(
      byCommand('resource upload').map((c) => c.args[c.args.indexOf('--resource-id') + 1]),
    ).toEqual(ids.resourceIds);
    // m2v com as duas referências, e o texto aponta cada uma pelo id da Dreamina (`{{res:…}}`).
    const create = byCommand('node create')[0]?.args ?? [];
    expect(create[create.indexOf('--mode') + 1]).toBe('m2v');
    expect(create.filter((a) => a.startsWith('res:'))).toEqual(
      ids.resourceIds.map((id) => `res:${id}`),
    );
    const prompt = create[create.indexOf('--prompt') + 1] ?? '';
    expect(prompt).toContain(`{{res:${ids.resourceIds[0]}}}`);
    expect(prompt).toContain(`{{res:${ids.resourceIds[1]}}}`);
    expect(prompt).not.toMatch(/\{\{ref:/);
    expect(create[create.indexOf('--model') + 1]).toBe('seedance_2.5');
    expect(create[create.indexOf('--resolution') + 1]).toBe('720p');
    // O teto confirmado é o MÁXIMO aprovado em créditos (≥ orçamento); o token NUNCA aparece no diário (INV-008).
    const confirm = byCommand('node confirm')[0]?.args ?? [];
    expect(Number(confirm[confirm.indexOf('--credit-ceiling') + 1])).toBe(
      Math.floor((job().maxUsdMicros as number) / PRICE),
    );
    const run = byCommand('node run')[0]?.args ?? [];
    expect(run[run.indexOf('--submit-id') + 1]).toBe(ids.submitId);
    expect(run[run.indexOf('--credit-token') + 1]).toBe('***');
    expect(JSON.stringify(b.journal())).not.toMatch(/fake-token-/);

    // Consulta: primeiro "rodando", depois pronto, com o custo do ORÇAMENTO (créditos × preço do crédito, INV-010).
    expect(await b.provider.poll(providerJobId)).toEqual({ state: 'running' });
    const done = await b.provider.poll(providerJobId);
    expect(done).toMatchObject({
      state: 'succeeded',
      costUsdMicros: credits * PRICE,
      meta: { quotedCredits: credits },
    });

    const asset = await b.provider.fetch(providerJobId, { maxBytes: 10_000_000 });
    expect(asset.contentType).toBe('video/mp4');
    expect(Buffer.from(asset.bytes.subarray(4, 8)).toString('latin1')).toBe('ftyp');
    expect(existsSync(join(b.home, 'downloads', ids.submitId))).toBe(false); // o arquivo temporário sai do volume
    // A conta pagou UMA vez.
    expect(readFakeState(join(b.home, 'state')).account?.credits).toBe(20_000 - credits);
  });

  it('a mesma referência de novo é a MESMA operação: a Dreamina devolve o envio registrado e não cobra outra vez', async () => {
    const b = bench();
    await connect(b);
    const first = await b.provider.submit(job());
    const second = await b.provider.submit(job());
    expect(second).toEqual(first);
    expect(readFakeState(join(b.home, 'state')).account?.credits).toBe(20_000 - 1850);
  });

  it('sem foto de referência: t2v, sem `--ref`', async () => {
    const b = bench();
    await connect(b);
    await b.provider.submit(job({ images: [], prompt: '10 s vertical ad of the product.' }));
    const create = b.journal().find((c) => c.command === 'node create')?.args ?? [];
    expect(create[create.indexOf('--mode') + 1]).toBe('t2v');
    expect(create).not.toContain('--ref');
  });

  it('orçamento acima do máximo aprovado: `over_ceiling`, sem confirmar, sem rodar, sem gastar (INV-011)', async () => {
    const b = bench({ DREAMINA_FAKE_QUOTE_PCT: '300' });
    await connect(b);
    const error = await b.provider.submit(job()).catch((e: unknown) => e);
    expect(error).toBeInstanceOf(VideoProviderError);
    expect((error as VideoProviderError).reason).toBe('over_ceiling');
    expect((error as VideoProviderError).details).toMatchObject({
      quotedCredits: 1850 * 3,
      quotedUsdMicros: 1850 * 3 * PRICE,
      maxUsdMicros: job().maxUsdMicros,
    });
    const calls = b.journal().map((c) => c.command);
    expect(calls).not.toContain('node confirm');
    expect(calls).not.toContain('node run');
    expect(readFakeState(join(b.home, 'state')).account?.credits).toBe(20_000);
  });

  it('o pedido que cita uma foto que não foi enviada é recusado antes de qualquer gasto', async () => {
    const b = bench();
    await connect(b);
    const error = await b.provider
      .submit(job({ images: [job().images[0] as string] }))
      .catch((e: unknown) => e);
    expect(isVideoProviderError(error) && error.reason).toBe('rejected');
    expect(b.journal().map((c) => c.command)).not.toContain('node quote');
  });

  it('o envio de foto com estado incerto não se repete em laço (`cli.upload_state_unknown`)', async () => {
    const b = bench({ DREAMINA_FAKE_FAIL: 'resource upload=cli.upload_state_unknown' });
    await connect(b);
    const error = await b.provider.submit(job()).catch((e: unknown) => e);
    expect(isVideoProviderError(error) && error.reason).toBe('rejected');
    expect(b.journal().filter((c) => c.command === 'resource upload')).toHaveLength(1);
  });

  it('o `node run` sem resposta clara deixa o desfecho desconhecido (`unavailable`): quem decide é a retomada, pelo mesmo id', async () => {
    const b = bench({ DREAMINA_FAKE_FAIL: 'node run=cli.transport_lost:retryable' });
    await connect(b);
    const error = await b.provider.submit(job()).catch((e: unknown) => e);
    expect(isVideoProviderError(error) && error.reason).toBe('unavailable');
  });
});

describe('a recusa da Dreamina no envio', () => {
  it('crédito insuficiente é a Dreamina dizendo não (`rejected`): nada é cobrado e não se repete', async () => {
    const b = bench({ DREAMINA_FAKE_CREDITS: '100' });
    await connect(b);
    const error = await b.provider.submit(job()).catch((e: unknown) => e);
    expect(isVideoProviderError(error) && error.reason).toBe('rejected');
    expect(readFakeState(join(b.home, 'state')).account?.credits).toBe(100);
    // A retomada confere pelo mesmo id: a Dreamina diz que o envio não existe (nada a adotar).
    expect(await b.provider.lookup(job())).toBeNull();
  });
});

describe('a retomada nunca reenvia às cegas (G-113, INV-011)', () => {
  it('antes de qualquer `node run`: nada foi enviado, reenviar com o mesmo id é seguro (`null`)', async () => {
    const b = bench();
    await connect(b);
    expect(await b.provider.lookup(job())).toBeNull();
    expect(b.journal().map((c) => c.command)).not.toContain('operation status');
  });

  it('depois do envio: adota a operação pelo MESMO submitId', async () => {
    const b = bench();
    await connect(b);
    const { providerJobId } = await b.provider.submit(job());
    expect(await b.provider.lookup(job())).toEqual({ providerJobId });
  });

  it('o envio pode ter saído e a Dreamina diz que não existe e pode ser refeito: `null` (reenvio com o mesmo id)', async () => {
    const b = bench({ DREAMINA_FAKE_FAIL: 'node run=cli.transport_lost:retryable' });
    await connect(b);
    await b.provider.submit(job()).catch(() => undefined);
    expect(await b.provider.lookup(job())).toBeNull();
  });

  it('o envio pode ter saído e a consulta falha: `submission_unknown` (o X5 termina sem reenviar)', async () => {
    const b = bench({
      DREAMINA_FAKE_FAIL:
        'node run=cli.transport_lost:retryable,operation status=cli.operation_identity_unknown',
    });
    await connect(b);
    await b.provider.submit(job()).catch(() => undefined);
    const error = await b.provider.lookup(job()).catch((e: unknown) => e);
    expect(isVideoProviderError(error) && error.reason).toBe('submission_unknown');
  });
});

describe('a sessão (login por código de dispositivo, conta, troca, saída)', () => {
  it('o desafio traz o link oficial e o código; a espera conecta; a conta mostra nome, créditos e vencimento', async () => {
    const b = bench({ DREAMINA_FAKE_APPROVE_MS: '-1' });
    expect(await b.session.loggedIn()).toBe(false);
    const start = await b.session.login(false);
    if (start.kind !== 'challenge') throw new Error('sem desafio');
    expect(start.challenge.verificationUri).toMatch(/^https:\/\/dreamina\.capcut\.com\//);
    expect(start.challenge.userCode).toMatch(/^[A-Z0-9]{4}-[A-Z0-9]{4}$/);
    // Ninguém autorizou: a espera termina sem login.
    expect(await b.session.wait(start.challenge, 1)).toEqual({ ok: false, reason: 'expired' });
    const account = await b.session.account(new Date('2026-10-29T10:00:00Z'));
    expect(account.ok).toBe(false);
  });

  it('logado: `already`; trocar de conta pede um código novo e a conta muda', async () => {
    const b = bench();
    await connect(b);
    expect(await b.session.login(false)).toEqual({ kind: 'already' });
    const first = await b.session.account(new Date('2026-10-29T10:00:00Z'));
    expect(first).toEqual({
      ok: true,
      account: {
        name: 'Conta de teste 1',
        credits: 20_000,
        creditsExpireAt: '2026-12-27T23:59:59.000Z',
        checkedAt: '2026-10-29T10:00:00.000Z',
      },
    });
    const again = await b.session.login(true);
    if (again.kind !== 'challenge') throw new Error('sem desafio');
    await b.session.wait(again.challenge, 5);
    const second = await b.session.account(new Date());
    expect(second.ok && second.account.name).toBe('Conta de teste 2');
    expect(await b.session.logout()).toBe(true);
    expect(await b.session.loggedIn()).toBe(false);
  });

  it('a conta: créditos em texto viram inteiro; o vencimento é o do lote mais próximo que ainda tem crédito', () => {
    expect(parseCredits('4,000')).toBe(4000);
    expect(parseCredits('1.234')).toBe(1234);
    expect(parseCredits('abc')).toBeNull();
    const view = accountView(
      AuthAccountData.parse({
        displayName: 'Vinycius\u0007',
        credits: {
          available: '1500',
          details: [
            { available: '0', expiresAt: '2026-11-01T00:00:00Z' },
            { available: '1000', expiresAt: '2027-01-27T00:00:00Z' },
            { available: '500', expiresAt: '2026-12-27T00:00:00Z' },
          ],
        },
        userId: 1,
      }),
      new Date('2026-10-29T00:00:00Z'),
    );
    expect(view).toEqual({
      name: 'Vinycius',
      credits: 1500,
      creditsExpireAt: '2026-12-27T00:00:00.000Z',
      checkedAt: '2026-10-29T00:00:00.000Z',
    });
  });

  it('um link que não é da Dreamina não vai para a tela (INV-004)', async () => {
    const b = bench({}, (base) => async (args, options) => {
      const out = await base(args, options);
      return { ...out, stdout: out.stdout.replaceAll('dreamina.capcut.com', 'evil.example.com') };
    });
    expect((await b.session.login(false)).kind).toBe('failed');
  });
});

describe('a CLI como processo (o mesmo caminho do executor)', () => {
  it('a falsa responde como o binário: versão fixada e `auth status`', async () => {
    const home = mkdtempSync(join(tmpdir(), 'dreamina-proc-'));
    const cli = new DreaminaCli({
      mode: 'fake',
      command: FAKE_SCRIPT,
      home,
      stateDir: join(home, 'state'),
      timeoutMs: 30_000,
      fakeEnv: { DREAMINA_FAKE: '1' },
    });
    const session = new DreaminaSession(cli);
    expect(await session.version()).toBe(DREAMINA_CLI_VERSION);
    expect(await session.loggedIn()).toBe(false);
    expect(readdirSync(join(home, 'state'))).toContain('fake-dreamina-calls.jsonl');
  }, 30_000);

  it('o processo filho recebe SÓ o ambiente mínimo: nenhuma outra credencial do executor chega à CLI (INV-001, INV-008)', () => {
    const env = cliEnvironment(
      {
        mode: 'real',
        command: '/usr/local/bin/dreamina-canvas',
        home: '/var/lib/dreamina',
        stateDir: '/var/lib/dreamina/state',
        timeoutMs: 1,
      },
      {
        SHOPIFY_TOKEN_WRITE: 'shpat_x',
        R2_SECRET_KEY_WRITE: 'r2',
        META_MCP_TOKEN_WRITE: 'meta',
        DATABASE_URL: 'postgres://executor_rw:pw@db/x',
        VAULT_PRIVATE_KEY_EXECUTOR: 'k',
        HTTPS_PROXY: 'http://proxy:3128',
        DREAMINA_FAKE_APPROVE_MS: '0',
      },
    );
    expect(Object.keys(env).sort()).toEqual(
      [
        'DREAMINA_CANVAS_STATE_DIR',
        'HOME',
        'HTTPS_PROXY',
        'LANG',
        'PATH',
        'XDG_CACHE_HOME',
        'XDG_CONFIG_HOME',
        'XDG_DATA_HOME',
      ].sort(),
    );
    expect(env.HOME).toBe('/var/lib/dreamina');
  });
});

describe('as formas que o adaptador lê, contra a falsa', () => {
  it('cada resposta da falsa passa pelo esquema de produção', async () => {
    const b = bench();
    await connect(b);
    const { providerJobId } = await b.provider.submit(job());
    const ref = parseJobRef(providerJobId);
    const raw = fakeTransport({ DREAMINA_CANVAS_STATE_DIR: join(b.home, 'state') });
    const data = async (args: string[]): Promise<unknown> => {
      const out = await raw(['--format', 'json', '--non-interactive', ...args]);
      const envelope = CliEnvelope.parse(JSON.parse(out.stdout));
      return envelope.ok ? (envelope as { data: unknown }).data : null;
    };
    expect(
      NodeQuoteData.safeParse(
        await data([
          'node',
          'quote',
          '--project-id',
          ref?.projectId ?? '',
          '--node-id',
          ref?.nodeId ?? '',
        ]),
      ).success,
    ).toBe(true);
    expect(
      OperationData.safeParse(
        await data([
          'operation',
          'status',
          ref?.submitId ?? '',
          '--project-id',
          ref?.projectId ?? '',
        ]),
      ).success,
    ).toBe(true);
    expect(AuthLoginData.safeParse(await data(['auth', 'login'])).success).toBe(true);
    expect(
      NodeConfirmData.safeParse({ creditConfirmationToken: 't', creditCeiling: 1 }).success,
    ).toBe(true);
    expect(NodeRunData.safeParse({ items: [] }).success).toBe(false); // sem item não é uma execução
    const target = join(b.home, 'x.mp4');
    const op = OperationData.parse(
      await data([
        'operation',
        'wait',
        ref?.submitId ?? '',
        '--project-id',
        ref?.projectId ?? '',
        '--timeout',
        '0',
      ]),
    );
    const download = ResourceDownloadData.parse(
      await data([
        'resource',
        'download',
        op.resources[0]?.resourceId ?? '',
        '--project-id',
        ref?.projectId ?? '',
        '--output',
        target,
      ]),
    );
    expect(download.sha256).toBe(createHash('sha256').update(readFileSync(target)).digest('hex'));
  });
});
