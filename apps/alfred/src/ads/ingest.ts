/**
 * A ingestão de métricas da Meta (M6; ADR-047 pontos 4, 5 e 8; T-606). Roda no `alfred-scheduler`, de 3 em 3 horas, com o token SÓ de leitura
 * (INV-001): espelha as contas e as entidades e grava `metrics_daily`.
 *
 *  - IDEMPOTENTE: a mesma coleta duas vezes não duplica. Cada (entidade, dia) guarda revisões; uma passada só acrescenta a próxima revisão
 *    se os números ou o estado "dia fechado" mudaram. Cada conta roda numa transação com trava, então duas passadas simultâneas esperam.
 *  - DINHEIRO em centavos de dólar (INV-010): conta em dólar passa direto; em outra moeda só com a taxa do dono (`ads.fx.<moeda>_usd_milli`).
 *    Sem a taxa a conta é registrada como não ingerível e NADA dela é lido além da própria conta (ADR-047 ponto 5).
 *  - O DIA é o do fuso da conta (`day_start` é o instante UTC em que ele começa); "fechado" é o dia que já terminou nesse fuso.
 *  - NADA se apaga: o que sumiu da plataforma continua no espelho. O que a plataforma devolve é dado não confiável (INV-004).
 */
import { addDays, dayBoundsUtc, localDate, uuidv7 } from '@homefy/core';
import { AD_LEVELS, accountIngestible, type AdLevel } from '@homefy/contracts/ads';
import { appendEvent, withTransaction, type Pool, type Queryable } from '@homefy/db';
import type { AdsReader, InsightRow } from '../connectors/meta';
import { noopLogger, type Logger } from '../lib/logger';
import { readLimit } from '../lib/limits';
import type { AdsConfig } from './config';
import { fxLimitKey, toUsdCents } from './fx';

/** Os níveis cujas métricas o E1 usa: o conjunto decide o orçamento e o anúncio mostra a fadiga do criativo. */
export const INSIGHT_LEVELS: readonly AdLevel[] = ['adset', 'ad'];
const LEVEL_ORDER: Record<AdLevel, number> = { campaign: 0, adset: 1, ad: 2 };

export interface AccountSummary {
  accountExternalId: string;
  currency: string;
  /** `true` se a conta é ingerível (dólar, ou outra moeda com a taxa do dono). */
  ingestible: boolean;
  entities: number;
  /** Linhas novas de `metrics_daily` (revisões acrescentadas). */
  revisions: number;
  /** Linhas da plataforma sobre entidades que o espelho não conhece (ignoradas). */
  unknownEntities: number;
}

export interface IngestSummary {
  accounts: AccountSummary[];
}

export interface AdsIngestOptions {
  /** Pool do `scheduler_rw`. */
  pool: Pool;
  reader: AdsReader;
  /** As contas que o Alfred pode ler; vazio = todas as que a plataforma mostra (só a Meta falsa). */
  accountIds: readonly string[];
  config: AdsConfig['ingest'];
  logger?: Logger;
  clock?: () => Date;
}

interface AccountRow {
  id: string;
  currency: string;
  ingestible: boolean;
}

const sameInsight = (a: number[], b: number[]): boolean => a.every((v, i) => v === b[i]);

export class AdsIngest {
  readonly #pool: Pool;
  readonly #reader: AdsReader;
  readonly #accountIds: readonly string[];
  readonly #config: AdsConfig['ingest'];
  readonly #log: Logger;
  readonly #clock: () => Date;

  constructor(options: AdsIngestOptions) {
    this.#pool = options.pool;
    this.#reader = options.reader;
    this.#accountIds = options.accountIds;
    this.#config = options.config;
    this.#log = options.logger ?? noopLogger;
    this.#clock = options.clock ?? (() => new Date());
  }

  /** Uma passada. Uma conta que falha não impede as outras; o erro da primeira que falhou sobe no fim para a fila tentar de novo. */
  async run(): Promise<IngestSummary> {
    const platformAccounts = await this.#reader.listAccounts();
    const wanted =
      this.#accountIds.length === 0
        ? platformAccounts
        : platformAccounts.filter((a) => this.#accountIds.includes(a.externalId));
    const summary: IngestSummary = { accounts: [] };
    let failure: unknown = null;
    for (const account of wanted) {
      try {
        summary.accounts.push(await this.#ingestAccount(account));
      } catch (error) {
        failure ??= error;
        this.#log.error(
          { conta: account.externalId, erro: error instanceof Error ? error.message : 'erro' },
          'falha ao ingerir uma conta da Meta; as outras seguem',
        );
      }
    }
    if (failure !== null) throw failure;
    return summary;
  }

  async #ingestAccount(
    account: Awaited<ReturnType<AdsReader['listAccounts']>>[number],
  ): Promise<AccountSummary> {
    const now = this.#clock();
    const rate =
      account.currency === 'USD'
        ? null
        : await readLimit(this.#pool, fxLimitKey(account.currency) as never);
    const ingestible = accountIngestible(account.currency, rate !== null);

    const row = await this.#upsertAccount(account, ingestible, now);
    if (!ingestible) {
      this.#log.warn(
        { conta: account.externalId, moeda: account.currency },
        'conta fora do dólar sem a taxa do dono: nada é ingerido (ADR-047 ponto 5)',
      );
      return {
        accountExternalId: account.externalId,
        currency: account.currency,
        ingestible: false,
        entities: 0,
        revisions: 0,
        unknownEntities: 0,
      };
    }

    // A leitura da plataforma acontece FORA da transação: a rede lenta não segura a trava do banco.
    const entities = await this.#reader.listEntities(account.externalId);
    const today = localDate(now, account.timeZone);
    const since = addDays(today, -(this.#config.lookback_days - 1));
    const insights: { level: AdLevel; rows: InsightRow[] }[] = [];
    for (const level of INSIGHT_LEVELS) {
      insights.push({
        level,
        rows: await this.#reader.getInsights({
          accountExternalId: account.externalId,
          level,
          since,
          until: today,
        }),
      });
    }

    return withTransaction(this.#pool, async (tx) => {
      await tx.query('SELECT pg_advisory_xact_lock(hashtext($1))', [`ads:ingest:${row.id}`]);
      const byExternal = await this.#mirrorEntities(tx, row, account.externalId, entities, rate);
      let revisions = 0;
      let unknown = 0;
      const perDate = new Map<string, number>();
      for (const { rows } of insights) {
        for (const r of rows) {
          const entity = byExternal.get(r.externalId);
          if (entity === undefined) {
            unknown += 1;
            continue;
          }
          const inserted = await this.#writeRevision(tx, entity, r, account, rate, today, now);
          if (inserted) {
            revisions += 1;
            perDate.set(r.date, (perDate.get(r.date) ?? 0) + 1);
          }
        }
      }
      for (const [date, count] of perDate) {
        await appendEvent(tx, {
          id: uuidv7(),
          type: 'metrics.ingested',
          subjectType: 'metrics',
          subjectId: `meta:${account.externalId}:${date}`,
          actor: 'system',
          correlationId: uuidv7(),
          payload: { platform: 'meta', date, rows: count },
        });
      }
      await tx.query(`UPDATE ad_accounts SET last_metrics_at = $2 WHERE id = $1`, [row.id, now]);
      return {
        accountExternalId: account.externalId,
        currency: account.currency,
        ingestible: true,
        entities: entities.length,
        revisions,
        unknownEntities: unknown,
      };
    });
  }

  /** Espelha a conta e avisa (`ads.account.synced`) quando ela é nova ou quando mudou a moeda ou se ela é ingerível. */
  async #upsertAccount(
    account: Awaited<ReturnType<AdsReader['listAccounts']>>[number],
    ingestible: boolean,
    now: Date,
  ): Promise<AccountRow> {
    return withTransaction(this.#pool, async (tx) => {
      const { rows: before } = await tx.query<AccountRow>(
        `SELECT id, currency, ingestible FROM ad_accounts WHERE platform = 'meta' AND external_id = $1`,
        [account.externalId],
      );
      // Dinheiro do teto da conta, na moeda dela: só é guardado quando a conta é em dólar (senão faltaria a taxa para comparar).
      const cap = account.currency === 'USD' ? account.spendCapCents : null;
      let row: AccountRow;
      if (before[0] === undefined) {
        const id = uuidv7();
        await tx.query(
          `INSERT INTO ad_accounts (id, platform, external_id, name, currency, time_zone, state, spend_cap_cents, ingestible, last_synced_at)
           VALUES ($1, 'meta', $2, $3, $4, $5, $6, $7, $8, $9)`,
          [
            id,
            account.externalId,
            account.name,
            account.currency,
            account.timeZone,
            account.state,
            cap,
            ingestible,
            now,
          ],
        );
        row = { id, currency: account.currency, ingestible };
      } else {
        await tx.query(
          `UPDATE ad_accounts SET name = $2, currency = $3, time_zone = $4, state = $5, spend_cap_cents = $6, ingestible = $7, last_synced_at = $8
            WHERE id = $1`,
          [
            before[0].id,
            account.name,
            account.currency,
            account.timeZone,
            account.state,
            cap,
            ingestible,
            now,
          ],
        );
        row = { id: before[0].id, currency: account.currency, ingestible };
      }
      if (
        before[0] === undefined ||
        before[0].currency !== account.currency ||
        before[0].ingestible !== ingestible
      ) {
        await appendEvent(tx, {
          id: uuidv7(),
          type: 'ads.account.synced',
          subjectType: 'metrics',
          subjectId: `meta:${account.externalId}`,
          actor: 'system',
          correlationId: uuidv7(),
          payload: {
            platform: 'meta',
            accountExternalId: account.externalId,
            currency: account.currency,
            ingestible,
          },
        });
      }
      return row;
    });
  }

  /** Campanhas, depois conjuntos, depois anúncios (o pai antes do filho). Devolve o espelho por id externo. */
  async #mirrorEntities(
    tx: Queryable,
    account: AccountRow,
    accountExternalId: string,
    entities: Awaited<ReturnType<AdsReader['listEntities']>>,
    rate: number | null,
  ): Promise<Map<string, { id: string; level: AdLevel }>> {
    const byExternal = new Map<string, { id: string; level: AdLevel }>();
    const ordered = [...entities].sort((a, b) => LEVEL_ORDER[a.level] - LEVEL_ORDER[b.level]);
    for (const e of ordered) {
      const parent =
        e.parentExternalId === null ? null : (byExternal.get(e.parentExternalId)?.id ?? null);
      // Filho cujo pai não veio: a plataforma devolveu uma árvore quebrada. Não inventamos pai; a entidade fica de fora.
      if (e.parentExternalId !== null && parent === null) {
        this.#log.warn(
          { conta: accountExternalId, nivel: e.level },
          'entidade sem pai na lista da Meta: ignorada',
        );
        continue;
      }
      const budget =
        e.dailyBudgetCents === null
          ? null
          : toUsdCents(e.dailyBudgetCents, account.currency, rate, 'up');
      const { rows } = await tx.query<{ id: string }>(
        `INSERT INTO ad_entities (id, account_id, platform, level, external_id, parent_id, name, status, daily_budget_cents)
         VALUES ($1, $2, 'meta', $3, $4, $5, $6, $7, $8)
         ON CONFLICT (platform, external_id)
         DO UPDATE SET name = EXCLUDED.name, status = EXCLUDED.status, daily_budget_cents = EXCLUDED.daily_budget_cents
         RETURNING id`,
        [uuidv7(), account.id, e.level, e.externalId, parent, e.name, e.status, budget],
      );
      byExternal.set(e.externalId, { id: (rows[0] as { id: string }).id, level: e.level });
    }
    return byExternal;
  }

  /** Acrescenta a próxima revisão do dia da entidade se os números ou o fechamento do dia mudaram. */
  async #writeRevision(
    tx: Queryable,
    entity: { id: string },
    r: InsightRow,
    account: { timeZone: string; currency: string },
    rate: number | null,
    today: string,
    now: Date,
  ): Promise<boolean> {
    const spend = toUsdCents(r.spendCents, account.currency, rate, 'up');
    const revenue = toUsdCents(r.revenueCents, account.currency, rate, 'down');
    if (spend === null || revenue === null) return false;
    const dayStart = dayBoundsUtc(r.date, account.timeZone).start;
    const closed = r.date < today;
    const values = [
      spend,
      r.impressions,
      r.clicks,
      r.addToCarts,
      r.checkouts,
      r.purchases,
      revenue,
      r.frequencyMilli,
    ];

    const { rows } = await tx.query<{
      revision: number;
      day_closed: boolean;
      spend_cents: string;
      impressions: string;
      clicks: string;
      add_to_carts: string;
      checkouts: string;
      purchases: string;
      revenue_cents: string;
      frequency_milli: number;
    }>(
      `SELECT revision, day_closed, spend_cents::text, impressions::text, clicks::text, add_to_carts::text, checkouts::text,
              purchases::text, revenue_cents::text, frequency_milli
         FROM metrics_daily WHERE entity_id = $1 AND day_start = $2 ORDER BY revision DESC LIMIT 1`,
      [entity.id, dayStart],
    );
    const last = rows[0];
    if (last !== undefined) {
      const lastValues = [
        Number(last.spend_cents),
        Number(last.impressions),
        Number(last.clicks),
        Number(last.add_to_carts),
        Number(last.checkouts),
        Number(last.purchases),
        Number(last.revenue_cents),
        last.frequency_milli,
      ];
      if (sameInsight(values, lastValues) && last.day_closed === closed) return false;
    }
    await tx.query(
      `INSERT INTO metrics_daily (entity_id, day_start, day_label, revision, day_closed, spend_cents, impressions, clicks, add_to_carts,
                                  checkouts, purchases, revenue_cents, frequency_milli, collected_at)
       VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10, $11, $12, $13, $14)`,
      [entity.id, dayStart, r.date, (last?.revision ?? 0) + 1, closed, ...values, now],
    );
    return true;
  }
}

export { AD_LEVELS };
