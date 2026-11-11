/**
 * O `alfred-updater` (M11; ADR-051 pontos 2 e 3; IMPLEMENTATION.md §17.6; ROADMAP T-1114): o único processo com o socket do Docker, sem credencial
 * de loja ou de anúncio e sem rede para fora (quem baixa as imagens é o daemon do Docker, do GHCR). Duas tarefas:
 *
 *  1. **Atualizar.** Pega o pedido do dono na fila (`system_update_requests`) e SÓ o aceita se: o evento `system.update_requested` dele está no
 *     Ledger assinado `operator` (só a API consegue), a versão é a publicada que o próprio updater viu, ela não é a que já está no ar e o pedido
 *     não venceu na fila (INV-011). Então: cópia do banco → baixar → migrar → subir → saúde. Se uma etapa falha depois de mexer na pilha, volta
 *     sozinho para a versão anterior e confere a saúde dela. Cada etapa fica na linha do pedido (a tela mostra o andamento) e o fim fica no
 *     Ledger: `system.updated` ou `system.update_rolled_back`.
 *  2. **Saúde.** A cada minuto grava CPU, memória e disco da VPS, os processos, a versão no ar e a publicada, e a última cópia do banco. Faz a
 *     cópia diária do banco quando a última passou do prazo.
 *
 * O texto para o dono é sempre do Alfred; a saída do Docker vai só para o log (INV-004).
 */
import { ReleaseVersion } from '@homefy/contracts/system';
import type { SystemUpdatePhase } from '@homefy/contracts/system';
import { uuidv7 } from '@homefy/core';
import { withTransaction, type Pool } from '@homefy/db';
import { emit } from '../ledger/emit';
import type { Logger } from '../lib/logger';
import { cpuPercent, cpuTimes, disk, memory, type CpuTimes } from './metrics';
import { UpdaterStepError, type BackupInfo, type UpdaterOps } from './ops';

export interface UpdaterSettings {
  /** Pedido mais velho que isto na fila vence sem fazer nada (INV-011). */
  requestTtlMinutes: number;
  /** Quanto a versão nova tem para ficar saudável. */
  healthTimeoutSeconds: number;
  /** De quanto em quanto tempo olhar se há versão publicada nova. */
  channelCheckMinutes: number;
  /** Cópia diária do banco: a cada tantas horas (0 = desligada). */
  backupEveryHours: number;
  /** A pasta cujo disco é medido (a da instalação, na VPS). */
  diskPath: string;
}

interface QueuedRow {
  id: string;
  from_version: string;
  target_version: string;
  requested_at: Date;
}

type FailedPhase = Exclude<SystemUpdatePhase, 'rollback'>;

const TERMINAL_MESSAGES = {
  expired: 'O pedido esperou demais na fila e não foi feito. Peça de novo.',
  noOrder: 'Pedido sem a ordem do dono no Ledger; nada foi feito.',
  notPublished:
    'Esta versão não é a publicada agora; nada foi feito. Atualize a tela e peça de novo.',
  same: 'O sistema já está nesta versão; nada foi feito.',
} as const;

const PHASE_LABEL: Record<FailedPhase, string> = {
  backup: 'na cópia do banco',
  pull: 'ao baixar a versão nova',
  migrate: 'nas migrações do banco',
  up: 'ao subir a versão nova',
  health: 'na checagem de saúde',
};

/** O prazo da saúde na frase do dono: segundos até 2 min, minutos depois. */
const waitLabel = (seconds: number): string =>
  seconds < 120 ? `${seconds} s` : `${Math.round(seconds / 60)} min`;

/** Depois de uma leitura do canal que falhou, a próxima tentativa. */
const RETRY_CHECK_MS = 5 * 60_000;

export class Updater {
  readonly #pool: Pool;
  readonly #ops: UpdaterOps;
  readonly #logger: Logger;
  readonly #settings: UpdaterSettings;
  readonly #now: () => Date;
  #available: string | null = null;
  #availableCheckedAt = 0;
  #lastCheckOk = false;
  #cpu: CpuTimes | null = null;
  #busy = false;

  constructor(options: {
    pool: Pool;
    ops: UpdaterOps;
    logger: Logger;
    settings: UpdaterSettings;
    now?: () => Date;
  }) {
    this.#pool = options.pool;
    this.#ops = options.ops;
    this.#logger = options.logger;
    this.#settings = options.settings;
    this.#now = options.now ?? (() => new Date());
  }

  /** A versão publicada que o updater viu por último (relê no prazo do canal, ou quando `force`). */
  async available(force = false): Promise<string | null> {
    const due =
      this.#now().getTime() - this.#availableCheckedAt >=
      this.#settings.channelCheckMinutes * 60_000;
    if (force || due || this.#availableCheckedAt === 0) {
      let seen: string | null = null;
      try {
        const read = await this.#ops.checkAvailable();
        seen = read !== null && ReleaseVersion.safeParse(read).success ? read : null;
      } catch (error) {
        this.#logger.warn({ err: error }, 'não deu para ver a versão publicada agora');
      }
      this.#lastCheckOk = seen !== null;
      if (seen !== null) {
        this.#available = seen;
        this.#availableCheckedAt = this.#now().getTime();
      } else {
        // O canal não respondeu: fica a última versão conhecida (antes virava "sem versão nova" pelo prazo inteiro, G-203) e tenta de novo em 5 min.
        // Sem NENHUMA leitura boa ainda, tenta a cada leitura de saúde, como sempre foi: a tela não fica sem versão por 5 min depois do boot.
        this.#availableCheckedAt =
          this.#available === null
            ? 0
            : this.#now().getTime() - this.#settings.channelCheckMinutes * 60_000 + RETRY_CHECK_MS;
      }
    }
    return this.#available;
  }

  /**
   * "Verificar agora" (G-203): se o dono pediu, relê o canal já, grava uma leitura de saúde (é ela que leva a versão à tela) e marca o pedido.
   * Não roda no meio de uma atualização. Devolve `true` quando atendeu.
   */
  async checkRequested(): Promise<boolean> {
    if (this.#busy) return false;
    const { rows } = await this.#pool.query<{ id: string }>(
      'SELECT id FROM system_channel_checks WHERE done_at IS NULL ORDER BY requested_at LIMIT 20',
    );
    if (rows.length === 0) return false;
    const seen = await this.available(true);
    const ok = this.#lastCheckOk;
    await this.sample();
    await this.#pool.query(
      'UPDATE system_channel_checks SET done_at = now(), seen_version = $2 WHERE id = ANY($1::uuid[]) AND done_at IS NULL',
      [rows.map((r) => r.id), ok ? seen : null],
    );
    this.#logger.info(
      { ok, versao: ok ? seen : null },
      'canal de versões conferido a pedido do dono',
    );
    return true;
  }

  /** Atende o pedido mais antigo da fila, se houver. Devolve `true` quando atendeu um. */
  async runOnce(): Promise<boolean> {
    if (this.#busy) return false;
    this.#busy = true;
    try {
      const { rows } = await this.#pool.query<QueuedRow>(
        `SELECT id, from_version, target_version, requested_at FROM system_update_requests
          WHERE status = 'queued' ORDER BY requested_at, id LIMIT 1`,
      );
      const row = rows[0];
      if (row === undefined) return false;
      await this.#handle(row);
      return true;
    } finally {
      this.#busy = false;
    }
  }

  async #handle(row: QueuedRow): Promise<void> {
    const ageMs = this.#now().getTime() - row.requested_at.getTime();
    if (ageMs > this.#settings.requestTtlMinutes * 60_000) {
      return this.#refuse(row, TERMINAL_MESSAGES.expired);
    }
    const { rows } = await this.#pool.query<{ ok: boolean }>(
      'SELECT system_update_order_recorded($1, $2) AS ok',
      [row.id, row.target_version],
    );
    if (rows[0]?.ok !== true) return this.#refuse(row, TERMINAL_MESSAGES.noOrder);
    const current = await this.#ops.currentVersion();
    if (current === row.target_version) return this.#refuse(row, TERMINAL_MESSAGES.same);
    const available = await this.available(true);
    if (available === null || available !== row.target_version) {
      return this.#refuse(row, TERMINAL_MESSAGES.notPublished);
    }
    await this.#update(row, current);
  }

  /** O pedido não é feito: vence sem tocar em nada, com a frase e o evento (a versão no ar segue). */
  async #refuse(row: QueuedRow, reason: string): Promise<void> {
    const claimed = await withTransaction(this.#pool, async (tx) => {
      const { rowCount } = await tx.query(
        `UPDATE system_update_requests SET status = 'expired', message = $2, finished_at = now()
          WHERE id = $1 AND status = 'queued'`,
        [row.id, reason],
      );
      if ((rowCount ?? 0) === 0) return false;
      await emit(tx, {
        type: 'system.update_rolled_back',
        subject: { type: 'system_update', id: row.id },
        actor: 'system',
        payload: {
          updateId: row.id,
          fromVersion: row.from_version,
          targetVersion: row.target_version,
          failedPhase: 'expired',
          restored: true,
          backupRef: null,
          reason,
        },
      });
      return true;
    });
    if (claimed) this.#logger.warn({ updateId: row.id, reason }, 'pedido de atualização recusado');
  }

  async #phase(id: string, phase: SystemUpdatePhase): Promise<void> {
    await this.#pool.query('UPDATE system_update_requests SET phase = $2 WHERE id = $1', [
      id,
      phase,
    ]);
  }

  async #update(row: QueuedRow, current: string): Promise<void> {
    const started = this.#now();
    const { rowCount } = await this.#pool.query(
      `UPDATE system_update_requests SET status = 'running', phase = 'backup', started_at = now()
        WHERE id = $1 AND status = 'queued'`,
      [row.id],
    );
    if ((rowCount ?? 0) === 0) return; // outro updater pegou (não deveria existir outro)
    const target = row.target_version;
    this.#logger.warn({ updateId: row.id, from: current, to: target }, 'atualização começou');

    let backup: BackupInfo | null = null;
    let touched = false; // a pilha já mudou? (a partir de "migrar", a volta é necessária)
    let failed: FailedPhase = 'backup';
    try {
      failed = 'backup';
      backup = await this.#ops.backup(`antes-de-${target}`, target);
      await this.#pool.query('UPDATE system_update_requests SET backup_ref = $2 WHERE id = $1', [
        row.id,
        backup.ref,
      ]);
      failed = 'pull';
      await this.#phase(row.id, 'pull');
      await this.#ops.prepare(target);
      failed = 'migrate';
      await this.#phase(row.id, 'migrate');
      touched = true;
      await this.#ops.migrate(target);
      failed = 'up';
      await this.#phase(row.id, 'up');
      await this.#ops.up(target);
      failed = 'health';
      await this.#phase(row.id, 'health');
      const health = await this.#ops.waitHealthy(
        target,
        this.#settings.healthTimeoutSeconds * 1000,
      );
      if (!health.healthy) {
        throw new UpdaterStepError(
          `A versão nova não ficou saudável em ${waitLabel(this.#settings.healthTimeoutSeconds)}.`,
          `sem saúde: ${health.failing.join(', ')}`,
        );
      }
    } catch (error) {
      await this.#rollBack(row, current, failed, touched, backup, error);
      return;
    }

    await this.#ops.commit(target, current);
    const seconds = Math.max(0, Math.round((this.#now().getTime() - started.getTime()) / 1000));
    await withTransaction(this.#pool, async (tx) => {
      await tx.query(
        `UPDATE system_update_requests SET status = 'updated', phase = NULL, finished_at = now(), message = $2
          WHERE id = $1`,
        [row.id, `Versão ${target} no ar.`],
      );
      await emit(tx, {
        type: 'system.updated',
        subject: { type: 'system_update', id: row.id },
        actor: 'system',
        payload: {
          updateId: row.id,
          fromVersion: current,
          toVersion: target,
          backupRef: (backup as BackupInfo).ref,
          seconds,
        },
      });
    });
    this.#logger.warn(
      { updateId: row.id, from: current, to: target, seconds },
      'atualização no ar',
    );
    // Por último, o próprio updater (por fora do contêiner dele): se falhar, a pilha já está na versão nova e o `infra/update.sh` resolve.
    await this.#ops.handOff(target).catch((error: unknown) => {
      this.#logger.error({ err: error }, 'o updater não conseguiu se trocar pela versão nova');
    });
  }

  async #rollBack(
    row: QueuedRow,
    current: string,
    failed: FailedPhase,
    touched: boolean,
    backup: BackupInfo | null,
    error: unknown,
  ): Promise<void> {
    const detail = error instanceof UpdaterStepError ? error.detail : String(error);
    this.#logger.error({ updateId: row.id, phase: failed, detail }, 'atualização falhou');
    let restored = true;
    if (touched) {
      await this.#phase(row.id, 'rollback');
      try {
        await this.#ops.up(current);
        const health = await this.#ops.waitHealthy(
          current,
          this.#settings.healthTimeoutSeconds * 1000,
        );
        restored = health.healthy;
        if (!health.healthy) {
          this.#logger.error(
            { updateId: row.id, failing: health.failing },
            'a versão anterior também não ficou saudável',
          );
        }
      } catch (rollbackError) {
        restored = false;
        this.#logger.error({ err: rollbackError, updateId: row.id }, 'a volta falhou');
      }
    }
    const why =
      failed === 'health' && error instanceof UpdaterStepError
        ? error.message
        : `Falhou ${PHASE_LABEL[failed]}.`;
    const reason = (
      restored
        ? `${why} O sistema segue na versão ${current}.`
        : `${why} A volta para a ${current} também falhou: use o infra/update.sh.`
    ).slice(0, 200);
    await withTransaction(this.#pool, async (tx) => {
      await tx.query(
        `UPDATE system_update_requests SET status = $2, phase = $3, finished_at = now(), message = $4
          WHERE id = $1`,
        [row.id, restored ? 'rolled_back' : 'failed', touched ? 'rollback' : failed, reason],
      );
      await emit(tx, {
        type: 'system.update_rolled_back',
        subject: { type: 'system_update', id: row.id },
        actor: 'system',
        payload: {
          updateId: row.id,
          fromVersion: current,
          targetVersion: row.target_version,
          failedPhase: failed,
          restored,
          backupRef: backup?.ref ?? null,
          reason,
        },
      });
    });
  }

  /** Uma leitura de saúde (e a cópia diária do banco, quando venceu). */
  async sample(): Promise<void> {
    const before = this.#cpu ?? cpuTimes();
    if (this.#cpu === null) await new Promise((r) => setTimeout(r, 500));
    const now = cpuTimes();
    this.#cpu = now;
    const cpuPct = cpuPercent(before, now);
    const mem = memory();
    const space = await disk(this.#settings.diskPath);
    const [processes, current, available] = await Promise.all([
      this.#ops.processes().catch(() => []),
      this.#ops.currentVersion(),
      this.available(),
    ]);
    let backup = await this.#ops.lastBackup().catch(() => null);
    backup = await this.#dailyBackup(backup);
    await this.#pool.query(
      `INSERT INTO system_health_samples
         (id, current_version, available_version, cpu_pct, mem_used_bytes, mem_total_bytes, disk_used_bytes, disk_total_bytes,
          processes, last_backup_ref, last_backup_at, last_backup_bytes)
       VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10, $11, $12)`,
      [
        uuidv7(),
        current,
        available,
        cpuPct,
        mem.used,
        mem.total,
        space.used,
        space.total,
        JSON.stringify(processes),
        backup?.ref ?? null,
        backup?.at ?? null,
        backup?.bytes ?? null,
      ],
    );
  }

  async #dailyBackup(last: BackupInfo | null): Promise<BackupInfo | null> {
    const every = this.#settings.backupEveryHours;
    if (every <= 0 || this.#busy) return last;
    if (last !== null && this.#now().getTime() - last.at.getTime() < every * 3_600_000) return last;
    try {
      const made = await this.#ops.backup('diaria');
      this.#logger.info({ backup: made.ref, bytes: made.bytes }, 'cópia diária do banco feita');
      return made;
    } catch (error) {
      this.#logger.error({ err: error }, 'a cópia diária do banco falhou');
      return last;
    }
  }
}
