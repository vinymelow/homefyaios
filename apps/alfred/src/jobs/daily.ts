/**
 * Agendador diário (T-104: a reconciliação noturna; depois, os briefings e a retro semanal). Existe no lugar do cron do
 * pg-boss por três razões que o projeto exige:
 *  - o horário é do relógio de PAREDE de um fuso (03:00 de Denver), e o fuso muda de horário de verão duas vezes por ano
 *    (`@homefy/core`, INV-010);
 *  - cada ocorrência é REIVINDICADA pela chave primária de `scheduled_runs` (a mesma técnica de `event_dispatch`), na
 *    MESMA transação que enfileira o job: com duas instâncias do scheduler ela acontece uma vez, e se o enfileiramento
 *    falha a reivindicação desfaz junto e a próxima verificação tenta de novo;
 *  - se o processo ficou fora do ar na hora marcada, a ocorrência perdida roda ao voltar (UMA vez, não uma por dia
 *    perdido: as tarefas daqui são idempotentes e a mais recente basta).
 * A primeira vez que um agendamento existe no banco, nada é "perdido": a ocorrência atual só é registrada, e o
 * trabalho de arranque (a primeira carga do catálogo) é do boot, não daqui.
 */
import { latestLocalTime } from '@homefy/core';
import { withTransaction, type Pool } from '@homefy/db';
import { noopLogger, type Logger } from '../lib/logger';
import type { JobQueue } from '../lib/queue';

export interface DailySchedule {
  /** Nome estável: junto da hora, é a chave de `scheduled_runs`. Não renomeie sem querer uma execução nova. */
  name: string;
  /** `HH:MM` no relógio de `timeZone`. */
  at: string;
  timeZone: string;
  /** Só neste dia da semana no relógio de `timeZone` (0 = domingo … 6 = sábado). Sem ele, todo dia. */
  weekday?: number;
  queue: string;
  /** A carga do job; o instante em que a ocorrência venceu entra como `dueAt` (ISO, UTC). */
  data: Record<string, unknown>;
}

export interface DailySchedulerOptions {
  /** Pool do papel `scheduler_rw`. */
  pool: Pool;
  jobs: JobQueue;
  schedules: readonly DailySchedule[];
  clock?: () => Date;
  /** De quanto em quanto tempo olhar se algo venceu, em ms. Padrão: 30 s. */
  tickMs?: number;
  logger?: Logger;
}

const WEEKDAY_INDEX: Readonly<Record<string, number>> = {
  Sun: 0,
  Mon: 1,
  Tue: 2,
  Wed: 3,
  Thu: 4,
  Fri: 5,
  Sat: 6,
};

/** O dia da semana (0 = domingo) de um instante, no relógio de parede do fuso. */
export function weekdayIn(at: Date, timeZone: string): number {
  const name = new Intl.DateTimeFormat('en-US', { weekday: 'short', timeZone }).format(at);
  return WEEKDAY_INDEX[name] ?? -1;
}

/** A ocorrência mais recente (até `now`) de um agendamento; com `weekday`, a do último dia da semana pedido. */
export function dueOf(schedule: DailySchedule, now: Date): Date {
  let due = latestLocalTime(schedule.at, schedule.timeZone, now);
  if (schedule.weekday === undefined) return due;
  for (let i = 0; i < 7 && weekdayIn(due, schedule.timeZone) !== schedule.weekday; i += 1) {
    due = latestLocalTime(schedule.at, schedule.timeZone, new Date(due.getTime() - 1));
  }
  return due;
}

export class DailyScheduler {
  readonly #pool: Pool;
  readonly #jobs: JobQueue;
  readonly #schedules: readonly DailySchedule[];
  readonly #clock: () => Date;
  readonly #tickMs: number;
  readonly #log: Logger;
  #timer: NodeJS.Timeout | null = null;
  #inFlight: Promise<string[]> | null = null;

  constructor(options: DailySchedulerOptions) {
    this.#pool = options.pool;
    this.#jobs = options.jobs;
    this.#schedules = options.schedules;
    this.#clock = options.clock ?? (() => new Date());
    this.#tickMs = options.tickMs ?? 30_000;
    this.#log = options.logger ?? noopLogger;
  }

  /** Verifica já (um agendamento vencido durante a queda roda ao subir) e depois a cada `tickMs`. */
  start(): void {
    if (this.#timer) return;
    const kick = (): void => {
      this.tick().catch((err: unknown) =>
        this.#log.error(
          { err },
          'falha ao verificar os agendamentos; nova tentativa no próximo intervalo',
        ),
      );
    };
    kick();
    this.#timer = setInterval(kick, this.#tickMs);
    this.#timer.unref();
  }

  async stop(): Promise<void> {
    if (this.#timer) clearInterval(this.#timer);
    this.#timer = null;
    await this.#inFlight?.catch(() => undefined);
  }

  /** Uma verificação. Devolve os nomes dos agendamentos que dispararam agora. Chamadas simultâneas se fundem numa. */
  tick(): Promise<string[]> {
    this.#inFlight ??= this.#tick().finally(() => {
      this.#inFlight = null;
    });
    return this.#inFlight;
  }

  async #tick(): Promise<string[]> {
    const fired: string[] = [];
    const now = this.#clock();
    for (const schedule of this.#schedules) {
      if (await this.#claimAndEnqueue(schedule, now)) fired.push(schedule.name);
    }
    return fired;
  }

  async #claimAndEnqueue(schedule: DailySchedule, now: Date): Promise<boolean> {
    const due = dueOf(schedule, now);
    return withTransaction(this.#pool, async (tx) => {
      const { rows: known } = await tx.query(
        'SELECT 1 FROM scheduled_runs WHERE name = $1 LIMIT 1',
        [schedule.name],
      );
      const claimed = await tx.query(
        'INSERT INTO scheduled_runs (name, due_at) VALUES ($1, $2) ON CONFLICT DO NOTHING',
        [schedule.name, due],
      );
      if (claimed.rowCount !== 1) return false; // outra instância (ou uma verificação anterior) já levou esta ocorrência
      if (known.length === 0) {
        this.#log.info(
          { agendamento: schedule.name, venceEm: due.toISOString() },
          'primeiro registro do agendamento: a ocorrência atual só foi anotada, nada a recuperar',
        );
        return false;
      }
      await this.#jobs.send(schedule.queue, { ...schedule.data, dueAt: due.toISOString() }, { tx });
      this.#log.info(
        { agendamento: schedule.name, venceEm: due.toISOString() },
        'agendamento disparado',
      );
      return true;
    });
  }
}
