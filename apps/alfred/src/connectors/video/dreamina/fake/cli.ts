/**
 * A CLI `dreamina-canvas` FALSA (M11, T-1110; ADR-050 ponto 1; INV-013): a mesma linha de comando e os mesmos envelopes JSON da 1.2.0, sem
 * rede, sem conta e sem crédito de verdade. O executor a roda como se fosse o binário (`DREAMINA_CLI` aponta para `main.fake-dreamina`), e os
 * testes de contrato a usam para fixar a forma de cada comando que o adaptador chama.
 *
 * Determinística: ids, códigos, créditos e vídeos saem de contadores e dos ids que o cliente manda. O estado mora num arquivo JSON na pasta de
 * estado da CLI (`DREAMINA_CANVAS_STATE_DIR`), com trava, porque cada chamada é um processo. Cada chamada fica num diário
 * (`fake-dreamina-calls.jsonl`) com os argumentos que importam e NUNCA o token de crédito nem o código de dispositivo (INV-008): os testes
 * conferem a ordem (orçar → confirmar com o teto → rodar com o mesmo id).
 *
 * Botões (variáveis de ambiente, só aqui):
 *   DREAMINA_FAKE_APPROVE_MS     o "dono" autoriza o login sozinho depois deste tempo (padrão 3000; -1: só por `__fake approve <código>`)
 *   DREAMINA_FAKE_CREDITS        os créditos de cada conta nova (padrão 20000)
 *   DREAMINA_FAKE_RUN_POLLS      quantas consultas respondem "rodando" antes de terminar (padrão 1)
 *   DREAMINA_FAKE_QUOTE_PCT      o orçamento em % do preço normal (padrão 100; 300 testa o teto)
 *   DREAMINA_FAKE_FAIL           `comando=código[:retryable]`: o comando (`node run`, `resource upload`...) falha com este erro
 */
import { createHash } from 'node:crypto';
import {
  appendFileSync,
  closeSync,
  existsSync,
  mkdirSync,
  openSync,
  readFileSync,
  renameSync,
  rmSync,
  statSync,
  writeFileSync,
} from 'node:fs';
import { dirname, join } from 'node:path';
import { mediaFor } from '../../fake/mp4-variants';

export const FAKE_CLI_VERSION = '1.2.0';

type Env = Readonly<Record<string, string | undefined>>;

interface Account {
  n: number;
  name: string;
  credits: number;
  expiresAt: string;
}
interface FakeState {
  version: 1;
  logins: number;
  account: Account | null;
  pending: Record<
    string,
    { n: number; userCode: string; createdAt: number; expiresAt: number; approved: boolean }
  >;
  projects: Record<string, { name: string }>;
  resources: Record<
    string,
    { projectId: string; kind: 'image' | 'video'; seconds: number; source?: string }
  >;
  nodes: Record<
    string,
    {
      projectId: string;
      model: string;
      resolution: string;
      seconds: number;
      mode: string;
      refs: string[];
      prompt: string;
      draftVersion: number;
    }
  >;
  tokens: Record<string, { nodeId: string; ceiling: number; expiresAt: number }>;
  submissions: Record<
    string,
    { projectId: string; nodeId: string; polls: number; resourceId: string; credits: number }
  >;
}

const emptyState = (): FakeState => ({
  version: 1,
  logins: 0,
  account: null,
  pending: {},
  projects: {},
  resources: {},
  nodes: {},
  tokens: {},
  submissions: {},
});

/** Créditos por segundo, como a Dreamina cobrou em 28/10 (`docs/runbooks/dreamina-ugc.md`). */
export function fakeCreditsPerSecond(model: string, resolution: string): number {
  if (model === 'seedance_2.0_fast') return 40;
  if (model === 'seedance_2.0_mini') return 28;
  if (model === 'seedance_2.5_draft' || resolution === '480p') return 85;
  if (resolution === '1080p') return 400;
  return 185;
}

const MODELS: Record<
  string,
  { min: number; max: number; resolutions: string[]; promptMax: number }
> = {
  'seedance_2.5': { min: 4, max: 30, resolutions: ['480p', '720p', '1080p'], promptMax: 15_000 },
  'seedance_2.5_draft': { min: 4, max: 30, resolutions: ['480p'], promptMax: 15_000 },
  'seedance_2.0': { min: 4, max: 15, resolutions: ['720p', '1080p', '4K'], promptMax: 4_000 },
  'seedance_2.0_fast': { min: 4, max: 15, resolutions: ['720p'], promptMax: 4_000 },
};

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/;
const NODE = /^node_[0-9abcdefghjkmnpqrstvwxyz]{10}$/;

interface Out {
  stdout: string;
  exitCode: number;
}

class CliExit extends Error {
  readonly out: Out;
  constructor(out: Out) {
    super('cli exit');
    this.out = out;
  }
}

const ok = (data: unknown): Out => ({
  stdout: `${JSON.stringify({ schemaVersion: '1', ok: true, data })}\n`,
  exitCode: 0,
});

function fail(
  exitCode: number,
  code: string,
  klass: string,
  message: string,
  extra: Record<string, unknown> = {},
): never {
  throw new CliExit({
    stdout: `${JSON.stringify({
      schemaVersion: '1',
      ok: false,
      error: { code, class: klass, message, retryable: false, requiredAction: 'none', ...extra },
    })}\n`,
    exitCode,
  });
}

const invalid = (message: string): never =>
  fail(2, 'cli.invalid_command', 'invalid_input', message);

/** Os argumentos depois do comando: `--flag valor` (repetível) e posicionais. */
function parseArgs(args: readonly string[]): {
  flags: Map<string, string[]>;
  positional: string[];
} {
  const flags = new Map<string, string[]>();
  const positional: string[] = [];
  for (let i = 0; i < args.length; i += 1) {
    const arg = args[i] as string;
    if (arg.startsWith('--')) {
      const name = arg.slice(2);
      const next = args[i + 1];
      if (next === undefined || next.startsWith('--')) {
        flags.set(name, [...(flags.get(name) ?? []), 'true']);
      } else {
        flags.set(name, [...(flags.get(name) ?? []), next]);
        i += 1;
      }
    } else {
      positional.push(arg);
    }
  }
  return { flags, positional };
}

const one = (flags: Map<string, string[]>, name: string): string | undefined =>
  flags.get(name)?.[0];
const need = (flags: Map<string, string[]>, name: string): string =>
  one(flags, name) ?? invalid(`--${name} is required`);

const sleepSync = (ms: number): void => {
  Atomics.wait(new Int32Array(new SharedArrayBuffer(4)), 0, 0, ms);
};

class Store {
  readonly dir: string;
  readonly #file: string;
  readonly #lock: string;

  constructor(dir: string) {
    this.dir = dir;
    mkdirSync(dir, { recursive: true });
    this.#file = join(dir, 'fake-dreamina.json');
    this.#lock = join(dir, 'fake-dreamina.lock');
  }

  /** Lê, muda e grava sob a trava (cada chamada da CLI é um processo). */
  update<T>(fn: (state: FakeState) => T): T {
    const deadline = Date.now() + 10_000;
    for (;;) {
      try {
        closeSync(openSync(this.#lock, 'wx'));
        break;
      } catch {
        try {
          if (Date.now() - statSync(this.#lock).mtimeMs > 30_000)
            rmSync(this.#lock, { force: true });
        } catch {
          /* a trava sumiu entre as duas chamadas */
        }
        if (Date.now() > deadline) throw new Error('trava da CLI falsa presa');
        sleepSync(15);
      }
    }
    try {
      const state = existsSync(this.#file)
        ? (JSON.parse(readFileSync(this.#file, 'utf8')) as FakeState)
        : emptyState();
      const result = fn(state);
      const tmp = `${this.#file}.${process.pid}.tmp`;
      writeFileSync(tmp, JSON.stringify(state));
      renameSync(tmp, this.#file);
      return result;
    } finally {
      rmSync(this.#lock, { force: true });
    }
  }

  journal(entry: Record<string, unknown>): void {
    appendFileSync(join(this.dir, 'fake-dreamina-calls.jsonl'), `${JSON.stringify(entry)}\n`);
  }
}

/** O que vai para o diário: o comando e os argumentos, com os segredos trocados por `***`. */
function sanitized(args: readonly string[]): string[] {
  const out = [...args];
  for (let i = 0; i < out.length; i += 1) {
    if ((out[i] === '--credit-token' || out[i] === '--device-code') && i + 1 < out.length)
      out[i + 1] = '***';
  }
  return out;
}

function failureFor(env: Env, command: string): void {
  const spec = env.DREAMINA_FAKE_FAIL;
  if (spec === undefined || spec === '') return;
  for (const item of spec.split(',')) {
    const [cmd, rest] = item.split('=');
    if (cmd?.trim() !== command || rest === undefined) continue;
    const [code, flag] = rest.split(':');
    fail(1, (code ?? 'cli.fake_failure').trim(), 'service_error', 'simulated failure', {
      retryable: flag === 'retryable',
    });
  }
}

const userCodeFor = (n: number): string => {
  const alphabet = 'ABCDEFGHJKLMNPQRSTUVWXYZ23456789';
  let x = 7919 * n + 104_729;
  let code = '';
  for (let i = 0; i < 8; i += 1) {
    code += alphabet[x % alphabet.length];
    x = Math.floor(x / alphabet.length) + 31 * (i + n);
  }
  return `${code.slice(0, 4)}-${code.slice(4)}`;
};

const ACCOUNT_EXPIRY = [
  '2026-12-27T23:59:59.000Z',
  '2027-01-27T23:59:59.000Z',
  '2027-02-27T23:59:59.000Z',
];

function requireLogin(state: FakeState): Account {
  if (state.account === null) {
    fail(
      11,
      'cli.authentication_required',
      'auth_required',
      'Authentication is required. Run auth login and retry.',
      {
        requiredAction: 'login',
      },
    );
  }
  return state.account as Account;
}

function quoteOf(state: FakeState, nodeId: string, env: Env): number {
  const node = state.nodes[nodeId];
  if (node === undefined) return 0;
  const pct = Number(env.DREAMINA_FAKE_QUOTE_PCT ?? '100');
  return Math.ceil((fakeCreditsPerSecond(node.model, node.resolution) * node.seconds * pct) / 100);
}

function operationOf(state: FakeState, submitId: string, env: Env, consume: boolean): unknown {
  const sub = state.submissions[submitId];
  if (sub === undefined) {
    return {
      operationRef: submitId,
      state: 'absent',
      resources: [],
      submission: {
        state: 'absent',
        resubmittable: true,
        adviceCode: 'not_submitted',
        advice: 'not submitted',
      },
    };
  }
  const needed = Number(env.DREAMINA_FAKE_RUN_POLLS ?? '1');
  if (consume) sub.polls += 1;
  const done = sub.polls > needed;
  return {
    operationRef: submitId,
    state: done ? 'succeeded' : 'running',
    resources: done
      ? [
          {
            resourceId: sub.resourceId,
            state: 'succeeded',
            width: 720,
            height: 1280,
            format: 'mp4',
          },
        ]
      : [{ resourceId: sub.resourceId, state: 'running' }],
    submission: {
      state: 'accepted',
      resubmittable: false,
      adviceCode: 'observe',
      advice: 'observe',
    },
  };
}

function fakeResourceId(seed: string): string {
  const hex = createHash('sha256').update(`fake-resource:${seed}`).digest('hex');
  return `${hex.slice(0, 8)}-${hex.slice(8, 12)}-4${hex.slice(13, 16)}-a${hex.slice(17, 20)}-${hex.slice(20, 32)}`;
}

/** Roda um comando da CLI falsa. `argv` sem o nome do programa. */
export async function fakeDreamina(
  argv: readonly string[],
  env: Env,
  now: () => number = Date.now,
): Promise<Out> {
  const dir = env.DREAMINA_CANVAS_STATE_DIR ?? join(env.HOME ?? '.', '.dreamina-fake');
  const store = new Store(dir);
  const globals = new Set(['--format', '--non-interactive', '--profile', '--yes']);
  const args: string[] = [];
  for (let i = 0; i < argv.length; i += 1) {
    const a = argv[i] as string;
    if (globals.has(a)) {
      if (a === '--format' || a === '--profile') i += 1;
      continue;
    }
    args.push(a);
  }
  const [group = '', sub = '', ...rest] = args;
  const command = ['auth', 'node', 'operation', 'resource', 'canvas', 'model', '__fake'].includes(
    group,
  )
    ? `${group} ${sub}`
    : group;
  const commandArgs = command === group ? [sub, ...rest].filter((a) => a !== '') : rest;
  store.journal({ at: new Date(now()).toISOString(), command, args: sanitized(commandArgs) });
  try {
    failureFor(env, command);
    return await dispatch(store, command, commandArgs, env, now);
  } catch (error) {
    if (error instanceof CliExit) return error.out;
    throw error;
  }
}

async function dispatch(
  store: Store,
  command: string,
  rawArgs: string[],
  env: Env,
  now: () => number,
): Promise<Out> {
  const { flags, positional } = parseArgs(rawArgs);
  switch (command) {
    case 'version':
      return ok({
        version: FAKE_CLI_VERSION,
        commit: 'fake',
        buildTime: '2026-10-28T07:05:41Z',
        edition: 'public',
        distribution: 'global',
        releaseDate: '2026-10-28',
      });
    case 'auth status':
      return ok(
        store.update((s) => ({
          loggedIn: s.account !== null,
          ...(s.account === null
            ? {}
            : { expiresAt: s.account.expiresAt, credentialStorage: 'file' }),
          profile: 'default',
          region: 'auto',
          environment: 'fake',
          authMode: 'oauth',
          distribution: 'global',
          version: FAKE_CLI_VERSION,
          edition: 'public',
        })),
      );
    case 'auth login':
      return ok(
        store.update((s) => {
          const force = flags.has('force');
          if (s.account !== null && !force) {
            return {
              status: 'already_logged_in',
              state: { loggedIn: true, expiresAt: s.account.expiresAt },
              ...meta(),
            };
          }
          if (force) s.account = null;
          s.logins += 1;
          const deviceCode = `fake-device-${s.logins}-${createHash('sha256').update(String(s.logins)).digest('hex').slice(0, 24)}`;
          const userCode = userCodeFor(s.logins);
          const createdAt = now();
          s.pending[deviceCode] = {
            n: s.logins,
            userCode,
            createdAt,
            expiresAt: createdAt + 600_000,
            approved: false,
          };
          return {
            status: 'authorization_pending',
            state: { loggedIn: false },
            challenge: {
              deviceCode,
              userCode,
              verificationUri: 'https://dreamina.capcut.com/canvas-cli/device',
              verificationUriComplete: `https://dreamina.capcut.com/canvas-cli/device?user_code=${userCode}`,
              pollSeconds: 1,
              expiresAt: new Date(createdAt + 600_000).toISOString(),
            },
            ...meta(),
          };
        }),
      );
    case 'auth wait': {
      const deviceCode = need(flags, 'device-code');
      const timeoutMs = durationMs(one(flags, 'timeout') ?? '10m');
      const approveMs = Number(env.DREAMINA_FAKE_APPROVE_MS ?? '3000');
      const credits = Number(env.DREAMINA_FAKE_CREDITS ?? '20000');
      const start = now();
      for (;;) {
        const outcome = store.update((s) => {
          const pending = s.pending[deviceCode];
          if (pending === undefined) return 'unknown' as const;
          if (now() > pending.expiresAt) return 'expired' as const;
          if (!pending.approved && approveMs >= 0 && now() - pending.createdAt >= approveMs)
            pending.approved = true;
          if (!pending.approved) return 'pending' as const;
          const n = pending.n;
          s.account = {
            n,
            name: `Conta de teste ${n}`,
            credits,
            expiresAt: ACCOUNT_EXPIRY[(n - 1) % ACCOUNT_EXPIRY.length] as string,
          };
          s.pending = Object.fromEntries(
            Object.entries(s.pending).filter(([key]) => key !== deviceCode),
          );
          return 'approved' as const;
        });
        if (outcome === 'approved') {
          return ok({
            status: 'logged_in',
            state: { loggedIn: true, credentialStorage: 'file' },
            ...meta(),
          });
        }
        if (outcome === 'unknown' || outcome === 'expired') {
          fail(
            11,
            'cli.device_code_expired',
            'auth_required',
            'The device authorization expired.',
            {
              requiredAction: 'login',
              reason: 'expired',
            },
          );
        }
        if (now() - start >= timeoutMs) {
          fail(
            20,
            'cli.authorization_pending',
            'operation_incomplete',
            'Authorization is still pending.',
            {
              requiredAction: 'resume',
            },
          );
        }
        await new Promise((resolve) => setTimeout(resolve, 100));
      }
    }
    case 'auth account':
      return ok(
        store.update((s) => {
          const account = requireLogin(s);
          return {
            displayName: account.name,
            availableCredits: String(account.credits),
            credits: {
              available: String(account.credits),
              details: [{ available: String(account.credits), expiresAt: account.expiresAt }],
            },
            userId: 1000 + account.n,
            isVip: true,
            vipLevel: 'standard',
          };
        }),
      );
    case 'auth logout':
      return ok(
        store.update((s) => {
          s.account = null;
          return { loggedOut: true };
        }),
      );
    case '__fake approve': {
      const code = positional[0] ?? invalid('user code');
      return ok(
        store.update((s) => {
          const entry = Object.values(s.pending).find((p) => p.userCode === code);
          if (entry !== undefined) entry.approved = true;
          return { approved: entry !== undefined };
        }),
      );
    }
    case 'model list':
      return ok({
        items: Object.entries(MODELS).map(([model, spec]) => ({
          type: 'video',
          model,
          displayName: model,
          modes: ['m2v', 't2v'].map((name) => ({
            name,
            flags: [
              {
                flag: '--prompt',
                required: name === 't2v',
                minLength: name === 't2v' ? 1 : 0,
                maxLength: spec.promptMax,
              },
              { flag: '--ratio', required: true, values: ['9:16', '16:9', '1:1'] },
              { flag: '--resolution', required: true, values: spec.resolutions },
              { flag: '--duration', required: true, min: spec.min, max: spec.max, step: 1 },
            ],
          })),
        })),
      });
    case 'canvas create': {
      const name = positional[0] ?? invalid('canvas name is required');
      const projectId = one(flags, 'project-id') ?? fakeResourceId(`project:${name}`);
      if (!UUID.test(projectId)) invalid('project-id must be a canonical UUID');
      return ok(
        store.update((s) => {
          requireLogin(s);
          s.projects[projectId] ??= { name };
          return {
            project: {
              projectId,
              name: s.projects[projectId]?.name ?? name,
              createdAt: 1_761_600_000_000,
              updatedAt: 1_761_600_000_000,
              webUrl: `https://dreamina.capcut.com/canvas/${projectId}`,
            },
            draftVersion: 1,
            current: false,
          };
        }),
      );
    }
    case 'resource upload': {
      const projectId = need(flags, 'project-id');
      const source = one(flags, 'source-url');
      if (source === undefined) invalid('--source-url or --file is required');
      if (!(source as string).startsWith('https://')) {
        fail(2, 'cli.invalid_source_url', 'invalid_input', 'The source URL must be https.');
      }
      const resourceId = one(flags, 'resource-id') ?? fakeResourceId(source as string);
      if (!UUID.test(resourceId)) invalid('resource-id must be a canonical UUID');
      return ok(
        store.update((s) => {
          requireLogin(s);
          if (s.projects[projectId] === undefined)
            fail(13, 'service.404', 'not_found', 'Project not found.');
          s.resources[resourceId] ??= {
            projectId,
            kind: 'image',
            seconds: 0,
            source: source as string,
          };
          return { resourceId, mediaType: 'image' };
        }),
      );
    }
    case 'node create': {
      if (positional[0] !== 'video') invalid('only video nodes are simulated');
      const projectId = need(flags, 'project-id');
      const nodeId = need(flags, 'node-id');
      if (!NODE.test(nodeId)) {
        fail(2, 'cli.invalid_command', 'invalid_input', 'Invalid command input.', {
          validation: { reasonCode: 'CLI_NODE_ID_INVALID', fieldPath: 'node-id' },
        });
      }
      const title = one(flags, 'title') ?? '';
      if (title.includes('+')) fail(2, 'service.2', 'invalid_input', 'invalid_input');
      const model = need(flags, 'model');
      const spec = MODELS[model] ?? invalid('unknown model');
      const resolution = need(flags, 'resolution');
      if (!spec.resolutions.includes(resolution)) invalid('resolution not offered by the model');
      if (!['9:16', '16:9', '1:1'].includes(need(flags, 'ratio')))
        invalid('ratio not offered by the model');
      const seconds = Number(need(flags, 'duration'));
      if (!Number.isInteger(seconds) || seconds < spec.min || seconds > spec.max)
        invalid('duration out of range');
      const mode = need(flags, 'mode');
      const refs = (flags.get('ref') ?? []).map((r) => {
        if (!/^res:[0-9a-f-]{36}$/.test(r) && !/^node:node_[0-9a-z]{10}$/.test(r)) {
          fail(
            2,
            'cli.invalid_generation_reference',
            'invalid_input',
            'Invalid generation reference.',
          );
        }
        return r.slice(4);
      });
      if (mode === 'm2v' && refs.length === 0) invalid('m2v needs at least one reference');
      if (mode === 't2v' && refs.length > 0) invalid('t2v takes no references');
      const prompt = one(flags, 'prompt') ?? '';
      if (prompt.length > spec.promptMax) invalid('prompt too long');
      if (/\{\{(?!res:[0-9a-f-]{36}\}\}|node:node_[0-9a-z]{10}\}\})/.test(prompt)) {
        fail(2, 'cli.invalid_generation_reference', 'invalid_input', 'Invalid prompt placeholder.');
      }
      return ok(
        store.update((s) => {
          requireLogin(s);
          if (s.projects[projectId] === undefined)
            fail(13, 'service.404', 'not_found', 'Project not found.');
          for (const r of refs) {
            if (s.resources[r]?.projectId !== projectId)
              fail(13, 'service.404', 'not_found', 'Reference not found.');
          }
          const previous = s.nodes[nodeId];
          s.nodes[nodeId] = {
            projectId,
            model,
            resolution,
            seconds,
            mode,
            refs,
            prompt,
            draftVersion: (previous?.draftVersion ?? 0) + (previous === undefined ? 1 : 0),
          };
          return {
            node: {
              nodeId,
              type: 'video',
              title,
              tags: [],
              upstreamNodeIds: [],
              downstreamNodeIds: [],
              executionDependencyNodeIds: [],
              resources: [],
              resourceObservedAtMs: 1_761_600_000_000,
            },
            mutation: {
              action: previous === undefined ? 'create' : 'noop',
              savedDraftVersion: s.nodes[nodeId]?.draftVersion ?? 1,
            },
          };
        }),
      );
    }
    case 'node quote': {
      const nodeId = need(flags, 'node-id');
      return ok(
        store.update((s) => {
          requireLogin(s);
          const node = s.nodes[nodeId];
          if (node === undefined) {
            return {
              items: [{ nodeId, error: { serviceCode: 404, message: 'node not found' } }],
              totalMaxCredits: 0,
              draftVersion: 0,
            };
          }
          const credits = quoteOf(s, nodeId, env);
          return {
            items: [{ nodeId, maxCredits: credits }],
            totalMaxCredits: credits,
            draftVersion: node.draftVersion,
            confirmable: true,
            confirmationRequired: true,
          };
        }),
      );
    }
    case 'node confirm': {
      const nodeId = need(flags, 'node-id');
      const ceiling = Number(need(flags, 'credit-ceiling'));
      if (!Number.isInteger(ceiling) || ceiling < 0)
        invalid('credit-ceiling must be a non-negative integer');
      return ok(
        store.update((s) => {
          requireLogin(s);
          if (s.nodes[nodeId] === undefined)
            fail(13, 'service.404', 'not_found', 'Node not found.');
          const credits = quoteOf(s, nodeId, env);
          if (ceiling < credits) {
            fail(
              10,
              'cli.credit_ceiling_too_low',
              'confirmation_required',
              'The ceiling is below the latest estimate.',
              {
                requiredAction: 'confirm',
              },
            );
          }
          const token = `fake-token-${createHash('sha256').update(`${nodeId}:${ceiling}:${now()}`).digest('hex').slice(0, 32)}`;
          s.tokens[token] = { nodeId, ceiling, expiresAt: now() + 600_000 };
          return {
            creditConfirmationToken: token,
            creditCeiling: ceiling,
            expiresAt: new Date(now() + 600_000).toISOString(),
          };
        }),
      );
    }
    case 'node run': {
      const projectId = need(flags, 'project-id');
      const nodeId = need(flags, 'node-id');
      const submitId = need(flags, 'submit-id');
      if (!UUID.test(submitId)) invalid('submit-id must be a canonical UUID');
      const token = one(flags, 'credit-token');
      return ok(
        store.update((s) => {
          const account = requireLogin(s);
          const existing = s.submissions[submitId];
          if (existing !== undefined) {
            // O mesmo envio de novo: a Dreamina devolve o que já registrou (idempotência pelo `submitId`), sem cobrar outra vez.
            return {
              items: [
                {
                  nodeId,
                  submitId,
                  state: 'ACCEPTED',
                  resources: [{ resourceId: existing.resourceId, state: 'pending' }],
                },
              ],
            };
          }
          const node = s.nodes[nodeId];
          if (node === undefined || node.projectId !== projectId)
            fail(13, 'service.404', 'not_found', 'Node not found.');
          const credits = quoteOf(s, nodeId, env);
          const grant = token === undefined ? undefined : s.tokens[token];
          if (
            grant === undefined ||
            grant.nodeId !== nodeId ||
            grant.expiresAt < now() ||
            grant.ceiling < credits
          ) {
            fail(
              10,
              'cli.generation_confirmation_required',
              'confirmation_required',
              'Credit confirmation is required.',
              {
                requiredAction: 'confirm',
              },
            );
          }
          if (account.credits < credits) {
            fail(13, 'service.insufficient_credits', 'insufficient_credits', 'Not enough credits.');
          }
          account.credits -= credits;
          if (token !== undefined)
            s.tokens = Object.fromEntries(
              Object.entries(s.tokens).filter(([key]) => key !== token),
            );
          const resourceId = fakeResourceId(`video:${submitId}`);
          s.submissions[submitId] = { projectId, nodeId, polls: 0, resourceId, credits };
          s.resources[resourceId] = {
            projectId,
            kind: 'video',
            seconds: (node as { seconds: number }).seconds,
          };
          return {
            items: [
              {
                nodeId,
                submitId,
                state: 'ACCEPTED',
                resources: [{ resourceId, state: 'pending' }],
              },
            ],
          };
        }),
      );
    }
    case 'operation status':
    case 'operation wait': {
      const submitId = positional[0] ?? invalid('operation-ref is required');
      return ok(
        store.update((s) => {
          requireLogin(s);
          return operationOf(s, submitId, env, true);
        }),
      );
    }
    case 'resource download': {
      const resourceId = positional[0] ?? invalid('resource-id is required');
      const output = need(flags, 'output');
      const seconds = store.update((s) => {
        requireLogin(s);
        const resource = s.resources[resourceId];
        if (resource?.kind !== 'video') fail(13, 'service.404', 'not_found', 'Resource not found.');
        return (resource as { seconds: number }).seconds;
      });
      const bytes = mediaFor(seconds, null);
      mkdirSync(dirname(output), { recursive: true });
      writeFileSync(output, bytes);
      return ok({
        resourceId,
        path: output,
        size: bytes.byteLength,
        sha256: createHash('sha256').update(bytes).digest('hex'),
      });
    }
    default:
      return invalid(`unknown command: ${command}`);
  }
}

function meta(): Record<string, string> {
  return {
    profile: 'default',
    region: 'auto',
    environment: 'fake',
    authMode: 'oauth',
    distribution: 'global',
    version: FAKE_CLI_VERSION,
    edition: 'public',
  };
}

/** `10m`, `30s`, `1500ms`, `0` → milissegundos. */
function durationMs(text: string): number {
  const m = /^(\d+)(ms|s|m|h)?$/.exec(text.trim());
  if (!m) return invalid('invalid duration');
  const value = Number(m[1]);
  switch (m[2]) {
    case 'ms':
      return value;
    case 'm':
      return value * 60_000;
    case 'h':
      return value * 3_600_000;
    default:
      return value * 1000;
  }
}

/** O estado e o diário da falsa (para os testes e o e2e conferirem o que "a Dreamina" recebeu). */
export function readFakeJournal(stateDir: string): { command: string; args: string[] }[] {
  const file = join(stateDir, 'fake-dreamina-calls.jsonl');
  if (!existsSync(file)) return [];
  return readFileSync(file, 'utf8')
    .split('\n')
    .filter((line) => line.trim() !== '')
    .map((line) => JSON.parse(line) as { command: string; args: string[] });
}

export function readFakeState(stateDir: string): FakeState {
  const file = join(stateDir, 'fake-dreamina.json');
  return existsSync(file) ? (JSON.parse(readFileSync(file, 'utf8')) as FakeState) : emptyState();
}

/** A CLI falsa sem processo: o mesmo `fakeDreamina`, como transporte do `DreaminaCli` (testes rápidos, sem `spawn`). */
export function fakeTransport(
  env: Env,
): (args: readonly string[]) => Promise<{ stdout: string; exitCode: number }> {
  return (args) => fakeDreamina(args, { DREAMINA_FAKE: '1', ...env });
}
