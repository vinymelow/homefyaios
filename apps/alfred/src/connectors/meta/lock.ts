/**
 * O `tools.lock.json` e a trava que ele arma (INV-007): antes do primeiro uso o conector lista as ferramentas do servidor e compara nome
 * e hash do esquema com o lock. Mudou uma que ele usa, o lado afetado (leitura ou escrita) desliga e quem chama recebe `tool_drift`.
 * No modo real, um lock ainda `verified: false` (nunca conferido contra a plataforma) NÃO liga as escritas.
 */
import lockFile from './tools.lock.json';
import { MetaError } from './errors';
import type { McpClient } from './mcp';
import { checkLock, type ToolAccess, type ToolLock } from './tools';

export const TOOL_LOCK = lockFile as ToolLock;

const OK_TTL_MS = 10 * 60_000;
const FAIL_TTL_MS = 60_000;

export class LockGate {
  readonly #client: McpClient;
  readonly #lock: ToolLock;
  readonly #access: ToolAccess;
  readonly #mode: 'real' | 'fake';
  readonly #now: () => number;
  #checkedAt = 0;
  #problems: string[] | null = null;
  /** Chamado uma vez a cada vez que o lock deixa de bater (o executor sobe o kill switch para o nível 1). */
  onDrift: ((problems: string[]) => void) | undefined;

  constructor(options: {
    client: McpClient;
    access: ToolAccess;
    mode: 'real' | 'fake';
    lock?: ToolLock;
    now?: () => number;
  }) {
    this.#client = options.client;
    this.#access = options.access;
    this.#mode = options.mode;
    this.#lock = options.lock ?? TOOL_LOCK;
    this.#now = options.now ?? Date.now;
  }

  async ensure(signal?: AbortSignal): Promise<void> {
    if (this.#access === 'write' && this.#mode === 'real' && !this.#lock.verified) {
      throw new MetaError(
        'lock_unverified',
        'o tools.lock.json ainda não foi conferido contra a Meta de verdade: as escritas ficam desligadas',
      );
    }
    const age = this.#now() - this.#checkedAt;
    if (this.#problems !== null && age < (this.#problems.length === 0 ? OK_TTL_MS : FAIL_TTL_MS)) {
      this.#throwIfDrift();
      return;
    }
    const listed = await this.#client.listTools(signal);
    const check = checkLock(this.#lock, listed, this.#access);
    const wasOk = this.#problems === null || this.#problems.length === 0;
    this.#problems = check.problems;
    this.#checkedAt = this.#now();
    if (!check.ok && wasOk) this.onDrift?.(check.problems);
    this.#throwIfDrift();
  }

  #throwIfDrift(): void {
    if (this.#problems !== null && this.#problems.length > 0) {
      throw new MetaError(
        'tool_drift',
        'as ferramentas da Meta mudaram em relação ao lock: o acesso foi desligado',
        {
          details: { problems: this.#problems },
        },
      );
    }
  }
}
