/**
 * O updater de VERDADE (M11; ADR-051): fala com o daemon do Docker da VPS pelo socket montado, com a CLI `docker compose` fixada na imagem
 * (`--target updater`). A pasta da instalação (`HOMEFY_DIR`, criada pelo `infra/install.sh`) é montada no MESMO caminho dentro do contêiner, para
 * os caminhos que o Compose manda ao daemon valerem no host:
 *
 *   $HOMEFY_DIR/homefy.env                    variáveis do Compose (hosts, pasta dos segredos, GID do Docker, repositório das imagens)
 *   $HOMEFY_DIR/compose.resources.yml         limites de memória e CPU da máquina (gerado pelo install.sh)
 *   $HOMEFY_DIR/secrets/*.env                 segredos (0600), gerados na própria VPS
 *   $HOMEFY_DIR/releases/<versão>/infra/      o pacote de infraestrutura daquela versão (tirado da imagem do alfred, nada compilado aqui)
 *   $HOMEFY_DIR/releases/<versão>/release.env as imagens daquela versão
 *   $HOMEFY_DIR/state/current, state/previous a versão no ar e a anterior
 *   $HOMEFY_DIR/backups/<UTC>-<rótulo>.dump    as cópias do banco (pg_dump -Fc)
 *
 *   $HOMEFY_DIR/docker/config.json             o login do GHCR (token só de leitura de pacotes), 0640 com o grupo do Docker
 *
 * `infra/update.sh` faz o MESMO caminho em shell (reserva pela linha de comando, ADR-051 "Reversão").
 */
import { spawn } from 'node:child_process';
import { createWriteStream } from 'node:fs';
import {
  mkdir,
  readdir,
  readFile,
  rename,
  rm,
  stat,
  symlink,
  unlink,
  writeFile,
} from 'node:fs/promises';
import { join } from 'node:path';
import { PROCESS_STATES, ReleaseVersion, RunningVersion } from '@homefy/contracts/system';
import type { ProcessState } from '@homefy/contracts/system';
import type { Logger } from '../lib/logger';
import {
  UpdaterStepError,
  type BackupInfo,
  type HealthWait,
  type ProcessInfo,
  type UpdaterOps,
} from './ops';

/** As imagens de uma versão (a mesma lista que o CI publica e que o install.sh baixa). */
export const RELEASE_IMAGES = ['alfred', 'alfred-executor', 'alfred-updater', 'jarvis'] as const;
/** As camadas do Compose na VPS, nesta ordem; por cima, os limites da máquina (`compose.resources.yml`, do install.sh). */
export const VPS_COMPOSE_FILES = ['compose.yml', 'compose.prod.yml'] as const;
const BACKUP_FILE = /^[0-9]{8}T[0-9]{6}Z-[A-Za-z0-9._-]{1,80}\.dump$/;

export interface DockerOpsOptions {
  /** A pasta da instalação na VPS (o mesmo caminho dentro do contêiner). */
  dir: string;
  /** `ghcr.io/<dono>` (minúsculas). */
  repo: string;
  /** A tag móvel que o CI aponta para a publicação mais nova do main. */
  channel: string;
  project: string;
  logger: Logger;
  /** O executável do Docker (padrão: `docker` do PATH da imagem). */
  docker?: string;
  now?: () => Date;
}

interface RunOptions {
  timeoutMs?: number;
  stdoutFile?: string;
}

interface RunResult {
  code: number;
  stdout: string;
  stderr: string;
}

const tail = (text: string, max = 2000): string =>
  text.length <= max ? text : `…${text.slice(-max)}`;

export class DockerComposeOps implements UpdaterOps {
  readonly #o: DockerOpsOptions;
  readonly #docker: string;
  readonly #now: () => Date;

  constructor(options: DockerOpsOptions) {
    this.#o = options;
    this.#docker = options.docker ?? 'docker';
    this.#now = options.now ?? (() => new Date());
  }

  #path(...parts: string[]): string {
    return join(this.#o.dir, ...parts);
  }

  image(name: (typeof RELEASE_IMAGES)[number], tag: string): string {
    return `${this.#o.repo}/${name}:${tag}`;
  }

  /** Os argumentos do Compose para uma versão (as camadas dela e os arquivos da máquina). */
  composeArgs(version: string): string[] {
    const infra = this.#path('releases', version, 'infra');
    return [
      'compose',
      '--project-name',
      this.#o.project,
      '--project-directory',
      infra,
      '--env-file',
      this.#path('homefy.env'),
      '--env-file',
      this.#path('releases', version, 'release.env'),
      ...VPS_COMPOSE_FILES.flatMap((file) => ['-f', join(infra, file)]),
      '-f',
      this.#path('compose.resources.yml'),
    ];
  }

  async #run(args: string[], options: RunOptions = {}): Promise<RunResult> {
    const timeoutMs = options.timeoutMs ?? 10 * 60_000;
    return new Promise((resolve, reject) => {
      const child = spawn(this.#docker, args, {
        stdio: ['ignore', 'pipe', 'pipe'],
        // Só o necessário: o caminho dos programas e onde está o login do GHCR (só leitura de pacotes; o daemon baixa com ele).
        env: {
          PATH: process.env.PATH ?? '/usr/local/bin:/usr/bin:/bin',
          HOME: '/tmp',
          DOCKER_CONFIG: process.env.DOCKER_CONFIG ?? join(this.#o.dir, 'docker'),
        },
      });
      let stdout = '';
      let stderr = '';
      const sink = options.stdoutFile
        ? createWriteStream(options.stdoutFile, { mode: 0o600 })
        : null;
      if (sink) child.stdout.pipe(sink);
      else child.stdout.on('data', (c: Buffer) => (stdout = tail(stdout + c.toString(), 200_000)));
      child.stderr.on('data', (c: Buffer) => (stderr = tail(stderr + c.toString(), 20_000)));
      const timer = setTimeout(() => child.kill('SIGKILL'), timeoutMs);
      child.once('error', (error) => {
        clearTimeout(timer);
        reject(error);
      });
      child.once('close', (code) => {
        clearTimeout(timer);
        const done = () => resolve({ code: code ?? 1, stdout, stderr });
        if (sink) sink.end(done);
        else done();
      });
    });
  }

  async #must(args: string[], message: string, options: RunOptions = {}): Promise<RunResult> {
    const result = await this.#run(args, options);
    if (result.code !== 0) {
      this.#o.logger.error(
        { args: args.slice(0, 4), code: result.code, stderr: tail(result.stderr) },
        message,
      );
      throw new UpdaterStepError(message, tail(result.stderr));
    }
    return result;
  }

  async currentVersion(): Promise<string> {
    try {
      const value = (await readFile(this.#path('state', 'current'), 'utf8')).trim();
      return RunningVersion.safeParse(value).success ? value : 'local';
    } catch {
      return 'local';
    }
  }

  async checkAvailable(): Promise<string | null> {
    const ref = this.image('alfred', this.#o.channel);
    const pulled = await this.#run(['pull', '--quiet', ref], { timeoutMs: 15 * 60_000 });
    if (pulled.code !== 0) {
      this.#o.logger.warn({ stderr: tail(pulled.stderr, 500) }, 'o canal de versões não respondeu');
      return null;
    }
    const inspected = await this.#run([
      'image',
      'inspect',
      '--format',
      '{{ index .Config.Labels "org.opencontainers.image.version" }}',
      ref,
    ]);
    const version = inspected.stdout.trim();
    return ReleaseVersion.safeParse(version).success ? version : null;
  }

  async backup(label: string): Promise<BackupInfo> {
    const at = this.#now();
    const stamp = at
      .toISOString()
      .replace(/[-:]/g, '')
      .replace(/\.\d+Z$/, 'Z');
    const safe = label.replace(/[^A-Za-z0-9._-]/g, '-').slice(0, 80);
    const ref = `${stamp}-${safe}.dump`;
    await mkdir(this.#path('backups'), { recursive: true, mode: 0o700 });
    const partial = this.#path('backups', `${ref}.partial`);
    const current = await this.currentVersion();
    await this.#must(
      [
        ...this.composeArgs(current),
        'exec',
        '-T',
        'postgres',
        'sh',
        '-c',
        'pg_dump -U "$POSTGRES_USER" -d "$POSTGRES_DB" -Fc',
      ],
      'A cópia do banco falhou.',
      { stdoutFile: partial, timeoutMs: 30 * 60_000 },
    ).catch(async (error: unknown) => {
      await rm(partial, { force: true });
      throw error;
    });
    const bytes = (await stat(partial)).size;
    if (bytes === 0) {
      await rm(partial, { force: true });
      throw new UpdaterStepError('A cópia do banco saiu vazia.');
    }
    await rename(partial, this.#path('backups', ref));
    return { ref, at, bytes };
  }

  async lastBackup(): Promise<BackupInfo | null> {
    let names: string[];
    try {
      names = (await readdir(this.#path('backups'))).filter((n) => BACKUP_FILE.test(n)).sort();
    } catch {
      return null;
    }
    const ref = names.at(-1);
    if (ref === undefined) return null;
    const info = await stat(this.#path('backups', ref));
    return { ref, at: info.mtime, bytes: info.size };
  }

  async prepare(version: string): Promise<void> {
    ReleaseVersion.parse(version);
    for (const name of RELEASE_IMAGES) {
      await this.#must(
        ['pull', '--quiet', this.image(name, version)],
        'Não deu para baixar a versão nova.',
        {
          timeoutMs: 20 * 60_000,
        },
      );
    }
    // O pacote de infraestrutura da versão sai da própria imagem (a VPS não tem o repositório nem compila nada).
    const release = this.#path('releases', version);
    await rm(release, { recursive: true, force: true });
    await mkdir(release, { recursive: true, mode: 0o750 });
    const created = await this.#must(
      ['create', this.image('alfred', version)],
      'Não deu para abrir o pacote da versão nova.',
    );
    const id = created.stdout.trim();
    try {
      await this.#must(
        ['cp', `${id}:/app/infra`, release],
        'Não deu para copiar o pacote da versão nova.',
      );
    } finally {
      await this.#run(['rm', '-f', id]);
    }
    const env = [
      `HOMEFY_VERSION=${version}`,
      `ALFRED_IMAGE=${this.image('alfred', version)}`,
      `ALFRED_EXECUTOR_IMAGE=${this.image('alfred-executor', version)}`,
      `ALFRED_UPDATER_IMAGE=${this.image('alfred-updater', version)}`,
      `JARVIS_IMAGE=${this.image('jarvis', version)}`,
    ];
    await writeFile(join(release, 'release.env'), `${env.join('\n')}\n`, { mode: 0o640 });
    // Segredos novos que esta versão pedir (um papel de banco novo, por exemplo): o gerador completa SEM trocar os que existem.
    await this.#must(
      [
        'run',
        '--rm',
        '--network',
        'none',
        '--user',
        '0:0',
        '-v',
        `${this.#o.dir}:${this.#o.dir}`,
        '--entrypoint',
        'node',
        this.image('alfred', version),
        '/app/infra/scripts/init-secrets.mjs',
        '--profile',
        'vps',
        '--dir',
        this.#path('secrets'),
      ],
      'Não deu para completar os segredos da versão nova.',
    );
  }

  async migrate(version: string): Promise<void> {
    await this.#must(
      [...this.composeArgs(version), 'run', '--rm', 'migrate'],
      'As migrações do banco falharam.',
      {
        timeoutMs: 15 * 60_000,
      },
    );
  }

  async up(version: string): Promise<void> {
    const services = await this.#must(
      [...this.composeArgs(version), 'config', '--services'],
      'Não deu para ler a pilha da versão.',
    );
    const list = services.stdout
      .split('\n')
      .map((s) => s.trim())
      .filter((s) => s !== '' && s !== 'alfred-updater');
    await this.#must(
      [...this.composeArgs(version), 'up', '-d', '--remove-orphans', ...list],
      'Não deu para subir a versão.',
      { timeoutMs: 15 * 60_000 },
    );
  }

  async waitHealthy(_version: string, timeoutMs: number): Promise<HealthWait> {
    const deadline = this.#now().getTime() + timeoutMs;
    let failing: string[] = ['(sem leitura)'];
    while (this.#now().getTime() < deadline) {
      const processes = await this.processes();
      failing = processes
        .filter((p) => p.name !== 'alfred-updater')
        .filter((p) => p.state !== 'healthy' && p.state !== 'running')
        .map((p) => p.name);
      if (processes.length > 0 && failing.length === 0) return { healthy: true, failing: [] };
      await new Promise((r) => setTimeout(r, 5000));
    }
    return { healthy: false, failing };
  }

  async commit(version: string, previous: string): Promise<void> {
    await mkdir(this.#path('state'), { recursive: true, mode: 0o750 });
    const write = async (name: string, value: string) => {
      const tmp = this.#path('state', `.${name}.tmp`);
      await writeFile(tmp, `${value}\n`, { mode: 0o640 });
      await rename(tmp, this.#path('state', name));
    };
    await write('previous', previous);
    await write('current', version);
    const link = this.#path('current');
    await unlink(link).catch(() => undefined);
    await symlink(join('releases', version), link).catch(() => undefined);
  }

  async handOff(version: string): Promise<void> {
    await this.#must(
      [
        'run',
        '-d',
        '--rm',
        '--network',
        'none',
        '--user',
        '0:0',
        '--name',
        `${this.#o.project}-updater-handoff-${Date.now().toString(36)}`,
        '-v',
        '/var/run/docker.sock:/var/run/docker.sock',
        '-v',
        `${this.#o.dir}:${this.#o.dir}`,
        '--entrypoint',
        'docker',
        this.image('alfred-updater', version),
        ...this.composeArgs(version),
        'up',
        '-d',
        '--no-deps',
        'alfred-updater',
      ],
      'Não deu para trocar o updater.',
    );
  }

  async processes(): Promise<ProcessInfo[]> {
    const listed = await this.#run([
      'ps',
      '-a',
      '--filter',
      `label=com.docker.compose.project=${this.#o.project}`,
      '--format',
      '{{json .}}',
    ]);
    if (listed.code !== 0) return [];
    return parseDockerPs(listed.stdout);
  }
}

/** `docker ps --format '{{json .}}'` → os serviços da pilha (sem os avulsos, como o `migrate`). Exportada para o teste. */
export function parseDockerPs(stdout: string): ProcessInfo[] {
  const byName = new Map<string, ProcessState>();
  for (const line of stdout.split('\n')) {
    if (line.trim() === '') continue;
    let row: { Labels?: string; State?: string; Status?: string };
    try {
      row = JSON.parse(line) as typeof row;
    } catch {
      continue;
    }
    const labels = new Map(
      (row.Labels ?? '').split(',').map((kv) => {
        const i = kv.indexOf('=');
        return [kv.slice(0, i), kv.slice(i + 1)] as const;
      }),
    );
    const name = labels.get('com.docker.compose.service');
    if (name === undefined || labels.get('com.docker.compose.oneoff') === 'True') continue;
    if (name === 'migrate') continue;
    if (!/^[a-z][a-z0-9-]{1,40}$/.test(name)) continue;
    const status = row.Status ?? '';
    const state: ProcessState =
      row.State === 'running'
        ? status.includes('(unhealthy)')
          ? 'unhealthy'
          : status.includes('(health: starting)')
            ? 'starting'
            : status.includes('(healthy)')
              ? 'healthy'
              : 'running'
        : row.State === 'restarting'
          ? 'restarting'
          : 'exited';
    byName.set(name, PROCESS_STATES.includes(state) ? state : 'exited');
  }
  return [...byName]
    .map(([name, state]) => ({ name, state }))
    .sort((a, b) => a.name.localeCompare(b.name));
}
