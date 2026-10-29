/**
 * O updater FALSO (M11; testes e e2e; INV-013): nada de Docker. Obedece a um arquivo JSON de controle (`FAKE_UPDATER_CONFIG`), relido a cada
 * passo, para o teste dizer qual versão está "publicada" e quais não ficam saudáveis:
 *
 *   { "available": "2026.10.29.2", "unhealthy": ["2026.10.29.2"], "failPhase": { "2026.10.29.3": "migrate" } }
 *
 * Cada etapa espera um pouco (`stepMs`), para a tela mostrar o andamento.
 */
import { existsSync, readFileSync } from 'node:fs';
import { ReleaseVersion, SYSTEM_UPDATE_PHASES } from '@homefy/contracts/system';
import { z } from 'zod';
import {
  UpdaterStepError,
  type BackupInfo,
  type HealthWait,
  type ProcessInfo,
  type UpdaterOps,
} from './ops';

const Control = z.strictObject({
  available: ReleaseVersion.nullable().optional(),
  unhealthy: z.array(ReleaseVersion).optional(),
  failPhase: z.record(ReleaseVersion, z.enum(SYSTEM_UPDATE_PHASES)).optional(),
});
type Control = z.infer<typeof Control>;

export const FAKE_PROCESSES = [
  'postgres',
  'alfred-api',
  'alfred-scheduler',
  'alfred-agents',
  'alfred-executor',
  'jarvis',
  'caddy',
  'alfred-updater',
] as const;

export class FakeUpdaterOps implements UpdaterOps {
  #current: string;
  #previous: string | null = null;
  #broken: string | null = null;
  readonly #backups: BackupInfo[] = [];
  readonly #controlFile: string | null;
  readonly #stepMs: number;
  readonly #now: () => Date;

  constructor(options: {
    current: string;
    controlFile: string | null;
    stepMs?: number;
    now?: () => Date;
  }) {
    this.#current = options.current;
    this.#controlFile = options.controlFile;
    this.#stepMs = options.stepMs ?? 300;
    this.#now = options.now ?? (() => new Date());
  }

  #control(): Control {
    if (this.#controlFile === null || !existsSync(this.#controlFile)) return {};
    try {
      return Control.parse(JSON.parse(readFileSync(this.#controlFile, 'utf8')));
    } catch {
      return {};
    }
  }

  async #step(version: string, phase: (typeof SYSTEM_UPDATE_PHASES)[number]): Promise<void> {
    await new Promise((r) => setTimeout(r, this.#stepMs));
    if (this.#control().failPhase?.[version] === phase) {
      throw new UpdaterStepError(`falha simulada em ${phase}`, `fake: ${phase} ${version}`);
    }
  }

  currentVersion(): Promise<string> {
    return Promise.resolve(this.#current);
  }

  checkAvailable(): Promise<string | null> {
    return Promise.resolve(this.#control().available ?? null);
  }

  async backup(label: string, forVersion?: string): Promise<BackupInfo> {
    if (forVersion !== undefined) await this.#step(forVersion, 'backup');
    const at = this.#now();
    const stamp = at
      .toISOString()
      .replace(/[-:]/g, '')
      .replace(/\.\d+Z$/, 'Z');
    const info = { ref: `${stamp}-${label}.dump`, at, bytes: 4096 + this.#backups.length };
    this.#backups.push(info);
    return info;
  }

  lastBackup(): Promise<BackupInfo | null> {
    return Promise.resolve(this.#backups.at(-1) ?? null);
  }

  prepare(version: string): Promise<void> {
    return this.#step(version, 'pull');
  }

  migrate(version: string): Promise<void> {
    return this.#step(version, 'migrate');
  }

  async up(version: string): Promise<void> {
    await this.#step(version, 'up');
    this.#broken = (this.#control().unhealthy ?? []).includes(version) ? version : null;
  }

  async waitHealthy(version: string): Promise<HealthWait> {
    await this.#step(version, 'health');
    return this.#broken === version
      ? { healthy: false, failing: ['alfred-api'] }
      : { healthy: true, failing: [] };
  }

  commit(version: string, previous: string): Promise<void> {
    this.#previous = previous;
    this.#current = version;
    return Promise.resolve();
  }

  handOff(): Promise<void> {
    return Promise.resolve();
  }

  processes(): Promise<ProcessInfo[]> {
    return Promise.resolve(
      FAKE_PROCESSES.map((name) => ({
        name,
        state: this.#broken !== null && name === 'alfred-api' ? 'unhealthy' : 'healthy',
      })),
    );
  }

  /** Só para os testes: a versão anterior gravada no último `commit`. */
  get previous(): string | null {
    return this.#previous;
  }
}
