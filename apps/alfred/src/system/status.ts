/**
 * A tela Ajustes pela API (M11; ADR-051; T-1114): a versão no ar e a publicada (o que o updater viu), o pedido de atualização mais recente, a
 * última leitura de saúde da VPS e os avisos de CPU e disco (acima do limite por mais tempo que o prazo, ADR-051 ponto 3). Só leitura de
 * `system_health_samples` e `system_update_requests`; a API grava só o pedido do dono (`requestSystemUpdate`).
 */
import {
  ALFRED_PROCESSES,
  compareReleaseVersions,
  IntegrationIdSchema,
  SystemProcess,
  type ProcessIntegrations,
  type SystemChannelCheck,
  type SystemStatus,
  type SystemUpdateView,
  type SystemWarning,
} from '@homefy/contracts/system';
import { ConflictError, uuidv7 } from '@homefy/core';
import { PG, parseDbError, withTransaction, type Pool, type Queryable } from '@homefy/db';
import { z } from 'zod';
import type { SystemOpsConfig } from '../config';
import { emit } from '../ledger/emit';

interface SampleRow {
  sampled_at: Date;
  current_version: string;
  available_version: string | null;
  cpu_pct: string;
  mem_used_bytes: string;
  mem_total_bytes: string;
  disk_used_bytes: string;
  disk_total_bytes: string;
  processes: unknown;
  last_backup_ref: string | null;
  last_backup_at: Date | null;
  last_backup_bytes: string | null;
}

interface RequestRow {
  id: string;
  from_version: string;
  target_version: string;
  status: SystemUpdateView['status'];
  phase: SystemUpdateView['phase'];
  message: string | null;
  backup_ref: string | null;
  requested_at: Date;
  started_at: Date | null;
  finished_at: Date | null;
}

const iso = (d: Date | null): string | null => (d === null ? null : d.toISOString());

export const toUpdateView = (r: RequestRow): SystemUpdateView => ({
  id: r.id,
  fromVersion: r.from_version,
  targetVersion: r.target_version,
  status: r.status,
  phase: r.phase,
  message: r.message,
  backupRef: r.backup_ref,
  requestedAt: r.requested_at.toISOString(),
  startedAt: iso(r.started_at),
  finishedAt: iso(r.finished_at),
});

const REQUEST_COLUMNS =
  'id, from_version, target_version, status, phase, message, backup_ref, requested_at, started_at, finished_at';

const pct = (used: number, total: number): number =>
  total <= 0 ? 0 : Math.round((used / total) * 10_000) / 100;

/**
 * Há quanto tempo a métrica está acima do limite, olhando da leitura mais nova para trás (para no primeiro ponto abaixo). Só conta se a série
 * cobre o prazo inteiro: dez minutos de leituras não dizem que passou de uma hora.
 */
export function sustainedWarnings(
  samples: readonly { at: Date; cpuPct: number; diskPct: number }[],
  thresholds: { cpuPct: number; diskPct: number; minutes: number },
  now: Date,
): SystemWarning[] {
  const newestFirst = [...samples].sort((a, b) => b.at.getTime() - a.at.getTime());
  const warnings: SystemWarning[] = [];
  for (const kind of ['cpu', 'disk'] as const) {
    const limit = kind === 'cpu' ? thresholds.cpuPct : thresholds.diskPct;
    const value = (s: (typeof samples)[number]) => (kind === 'cpu' ? s.cpuPct : s.diskPct);
    let oldest: Date | null = null;
    let sum = 0;
    let count = 0;
    for (const s of newestFirst) {
      if (value(s) <= limit) break;
      oldest = s.at;
      sum += value(s);
      count += 1;
    }
    if (oldest === null || count === 0) continue;
    const minutes = Math.floor((now.getTime() - oldest.getTime()) / 60_000);
    if (minutes >= thresholds.minutes) {
      warnings.push({ kind, pct: Math.round((sum / count) * 100) / 100, minutes });
    }
  }
  return warnings;
}

const Processes = z.array(SystemProcess);

interface IntegrationRow {
  process: string;
  integration: string;
  state: 'on' | 'off';
  simulated: boolean;
  missing: string[];
  detail: string | null;
  started_at: Date;
  loaded_at: Date;
  reloads: number;
}

/** O estado de cada integração em cada processo (ADR-053), agrupado por processo na ordem de `ALFRED_PROCESSES`. */
export async function processIntegrations(db: Queryable): Promise<ProcessIntegrations[]> {
  const { rows } = await db.query<IntegrationRow>(
    `SELECT process, integration, state, simulated, missing, detail, started_at, loaded_at, reloads
       FROM process_integrations ORDER BY process, integration`,
  );
  const out: ProcessIntegrations[] = [];
  for (const process of ALFRED_PROCESSES) {
    const mine = rows.filter((r) => r.process === process);
    const first = mine[0];
    if (first === undefined) continue;
    out.push({
      process,
      startedAt: first.started_at.toISOString(),
      loadedAt: new Date(Math.max(...mine.map((r) => r.loaded_at.getTime()))).toISOString(),
      reloads: Math.max(...mine.map((r) => r.reloads)),
      integrations: mine.flatMap((r) => {
        const id = IntegrationIdSchema.safeParse(r.integration);
        if (!id.success) return []; // uma versão mais nova do processo relatou algo que esta API não conhece
        return [
          {
            integration: id.data,
            state: r.state,
            simulated: r.simulated,
            missing: r.missing,
            detail: r.detail,
          },
        ];
      }),
    });
  }
  return out;
}

export async function systemStatus(
  db: Queryable,
  settings: SystemOpsConfig,
  now: Date = new Date(),
): Promise<SystemStatus> {
  const [latestSample, latestRequest, window, integrations] = await Promise.all([
    db.query<SampleRow>('SELECT * FROM system_health_samples ORDER BY sampled_at DESC LIMIT 1'),
    db.query<RequestRow>(
      `SELECT ${REQUEST_COLUMNS} FROM system_update_requests ORDER BY requested_at DESC, id DESC LIMIT 1`,
    ),
    db.query<{
      sampled_at: Date;
      cpu_pct: string;
      disk_used_bytes: string;
      disk_total_bytes: string;
    }>(
      `SELECT sampled_at, cpu_pct, disk_used_bytes, disk_total_bytes FROM system_health_samples
        WHERE sampled_at > $1 ORDER BY sampled_at DESC`,
      [new Date(now.getTime() - (settings.warnMinutes + 15) * 60_000)],
    ),
    processIntegrations(db),
  ]);
  const sample = latestSample.rows[0];
  const request = latestRequest.rows[0];
  const channelCheck = await latestChannelCheck(db);
  const thresholds = {
    cpuPct: settings.cpuWarnPct,
    diskPct: settings.diskWarnPct,
    minutes: settings.warnMinutes,
  };
  const seenAt = sample?.sampled_at ?? null;
  const online =
    seenAt !== null && now.getTime() - seenAt.getTime() <= settings.updaterStaleSeconds * 1000;
  const current = sample?.current_version ?? null;
  const available = sample?.available_version ?? null;
  const updateAvailable =
    available !== null &&
    current !== null &&
    (current === 'local' || !/^[0-9]{4}\./.test(current)
      ? available !== current
      : compareReleaseVersions(available, current) > 0);
  const parsedProcesses = Processes.safeParse(sample?.processes ?? []);

  return {
    current,
    available,
    updateAvailable,
    updaterOnline: online,
    updaterSeenAt: iso(seenAt),
    update: request === undefined ? null : toUpdateView(request),
    channelCheck,
    health:
      sample === undefined
        ? null
        : {
            sampledAt: sample.sampled_at.toISOString(),
            cpuPct: Number(sample.cpu_pct),
            memUsedBytes: Number(sample.mem_used_bytes),
            memTotalBytes: Number(sample.mem_total_bytes),
            diskUsedBytes: Number(sample.disk_used_bytes),
            diskTotalBytes: Number(sample.disk_total_bytes),
            processes: parsedProcesses.success ? parsedProcesses.data : [],
            lastBackup:
              sample.last_backup_ref === null || sample.last_backup_at === null
                ? null
                : {
                    ref: sample.last_backup_ref,
                    at: sample.last_backup_at.toISOString(),
                    bytes: Number(sample.last_backup_bytes ?? 0),
                  },
          },
    warnings: sustainedWarnings(
      window.rows.map((r) => ({
        at: r.sampled_at,
        cpuPct: Number(r.cpu_pct),
        diskPct: pct(Number(r.disk_used_bytes), Number(r.disk_total_bytes)),
      })),
      thresholds,
      now,
    ),
    integrations,
    thresholds,
  };
}

/**
 * "Atualizar" (a rota já exigiu passkey recente): confere de novo que o updater está no ar e que a versão pedida é a publicada que ele viu, e
 * grava o pedido e o evento `system.update_requested` (a ordem que o updater confere no Ledger) na mesma transação.
 */
export async function requestSystemUpdate(
  pool: Pool,
  settings: SystemOpsConfig,
  targetVersion: string,
  now: Date = new Date(),
): Promise<SystemUpdateView> {
  const status = await systemStatus(pool, settings, now);
  if (!status.updaterOnline || status.current === null) {
    throw new ConflictError(
      'system.updater_offline',
      'O atualizador não respondeu nos últimos minutos. Nada foi pedido.',
    );
  }
  if (status.update !== null && ['queued', 'running'].includes(status.update.status)) {
    throw new ConflictError('system.update_in_progress', 'Já há uma atualização em andamento.', {
      details: { updateId: status.update.id },
    });
  }
  if (status.available !== targetVersion || !status.updateAvailable) {
    throw new ConflictError(
      'system.version_not_available',
      'Esta versão não é a publicada mais nova. Atualize a tela.',
    );
  }
  const id = uuidv7();
  try {
    return await withTransaction(pool, async (tx) => {
      await tx.query(
        'INSERT INTO system_update_requests (id, from_version, target_version) VALUES ($1, $2, $3)',
        [id, status.current, targetVersion],
      );
      await emit(tx, {
        type: 'system.update_requested',
        subject: { type: 'system_update', id },
        actor: 'operator',
        payload: { updateId: id, fromVersion: status.current as string, targetVersion },
      });
      const { rows } = await tx.query<RequestRow>(
        `SELECT ${REQUEST_COLUMNS} FROM system_update_requests WHERE id = $1`,
        [id],
      );
      return toUpdateView(rows[0] as RequestRow);
    });
  } catch (error) {
    if (parseDbError(error).sqlstate === PG.uniqueViolation) {
      throw new ConflictError('system.update_in_progress', 'Já há uma atualização em andamento.');
    }
    throw error;
  }
}

interface CheckRow {
  requested_at: Date;
  done_at: Date | null;
  seen_version: string | null;
}

const toCheckView = (row: CheckRow): SystemChannelCheck => ({
  requestedAt: row.requested_at.toISOString(),
  doneAt: iso(row.done_at),
  ok: row.done_at !== null && row.seen_version !== null,
});

/** A última conferência pedida pelo dono ("Verificar agora", G-203). Uma falha de leitura aqui não derruba a tela Ajustes: volta `null`. */
async function latestChannelCheck(db: Queryable): Promise<SystemChannelCheck | null> {
  try {
    const { rows } = await db.query<CheckRow>(
      `SELECT requested_at, done_at, seen_version FROM system_channel_checks ORDER BY requested_at DESC, id DESC LIMIT 1`,
    );
    return rows[0] === undefined ? null : toCheckView(rows[0]);
  } catch {
    return null;
  }
}

/** Um pedido aberto há menos disto ainda vale: o segundo toque no botão não abre outro. */
const CHECK_OPEN_MS = 2 * 60_000;

/**
 * "Verificar agora" (G-203): grava o pedido para o `alfred-updater` reler o canal de versões. A API nunca fala com o Docker. É só leitura do
 * canal (nada é instalado), então basta a sessão: sem passkey e sem evento no Ledger. Um pedido aberto recente é devolvido em vez de duplicado.
 */
export async function requestChannelCheck(
  pool: Pool,
  now: Date = new Date(),
): Promise<SystemChannelCheck> {
  const { rows: open } = await pool.query<CheckRow>(
    `SELECT requested_at, done_at, seen_version FROM system_channel_checks
      WHERE done_at IS NULL AND requested_at > $1 ORDER BY requested_at DESC LIMIT 1`,
    [new Date(now.getTime() - CHECK_OPEN_MS)],
  );
  if (open[0] !== undefined) return toCheckView(open[0]);
  const { rows } = await pool.query<CheckRow>(
    `INSERT INTO system_channel_checks (id) VALUES ($1) RETURNING requested_at, done_at, seen_version`,
    [uuidv7()],
  );
  return toCheckView(rows[0] as CheckRow);
}
