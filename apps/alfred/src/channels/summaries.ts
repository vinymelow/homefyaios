/**
 * `STATUS` e `CUSTOS` (ADR-039 ponto 3; RECONCILIATION G-83): resumos montados por código a partir do banco. Nenhum número vem de
 * fora do banco, cada um aparece ao lado da comparação que existe, e o que ainda não tem dado diz "sem dados" em vez de inventar
 * (vendas e gasto de anúncios chegam com o M6). Só leitura: roda com o papel `api_rw` e não muda nada.
 */
import { MACRO_STAGE_OF, MACRO_STAGES, type MacroStage } from '@homefy/contracts';
import { addDays, dayBoundsUtc, localDate, localToUtc, parseLocalDate } from '@homefy/core';
import { getKillswitch, type Queryable } from '@homefy/db';
import { formatMicros, formatSpan, formatUsd, formatWhen, oneLine } from './format';
import type { ChannelLimits } from './limits';

export interface SummaryContext {
  now: Date;
  limits: Pick<ChannelLimits, 'ownerTimeZone' | 'aiDailyCapCents'>;
}

const MACRO_LABEL: Record<MacroStage, string> = {
  ENTRY: 'Entrada',
  CREATION: 'Criação',
  BLOCKED: 'Bloqueado',
  READY: 'Pronto para publicar',
  PUBLISHED: 'Publicado',
  CREATIVES: 'Criativos',
  TESTING: 'Em teste',
  SCALING: 'Escala',
  CLOSED: 'Encerrado',
};

const KILLSWITCH_LABEL = ['normal', 'sem escala', 'anúncios pausados', 'tudo parado'] as const;
export const killswitchLabel = (level: number): string => KILLSWITCH_LABEL[level] ?? 'desconhecido';

/** Quantos por cento `micros` (micro-dólares) são de `capCents` (centavos), em inteiros: o gasto arredondado para cima ao centavo. */
export const percentOf = (micros: number, capCents: number): number =>
  Math.min(999, Math.floor((Math.floor((micros + 9_999) / 10_000) * 100) / capCents));

/** Quanto se gastou entre dois instantes, total e por fornecedor (do maior para o menor). */
export async function costBetween(
  db: Queryable,
  from: Date,
  to: Date,
): Promise<{ total: number; byProvider: Array<{ provider: string; micros: number }> }> {
  const { rows } = await db.query<{ provider: string; micros: string }>(
    `SELECT provider, sum(cost_usd_micros)::text AS micros
       FROM cost_ledger WHERE ts >= $1 AND ts < $2
      GROUP BY provider ORDER BY sum(cost_usd_micros) DESC, provider`,
    [from, to],
  );
  const byProvider = rows.map((r) => ({ provider: r.provider, micros: Number(r.micros) }));
  return { total: byProvider.reduce((sum, r) => sum + r.micros, 0), byProvider };
}

export async function buildCostsText(db: Queryable, ctx: SummaryContext): Promise<string> {
  const tz = ctx.limits.ownerTimeZone;
  const today = localDate(ctx.now, tz);
  const { start: dayStart, end: dayEnd } = dayBoundsUtc(today, tz);
  const yesterday = dayBoundsUtc(addDays(today, -1), tz);
  const { year, month } = parseLocalDate(today);
  const monthStart = localToUtc({ year, month, day: 1, hour: 0, minute: 0 }, tz);

  // Em sequência: quem chama pode estar dentro de uma transação, que é uma conexão só.
  const now = await costBetween(db, dayStart, dayEnd);
  const before = await costBetween(db, yesterday.start, yesterday.end);
  const inMonth = await costBetween(db, monthStart, dayEnd);

  const cap = ctx.limits.aiDailyCapCents;
  const todayLine =
    cap === null
      ? `Hoje: ${formatMicros(now.total)} (sem teto diário definido)`
      : `Hoje: ${formatMicros(now.total)} de ${formatUsd(cap)} (${
          cap === 0 ? 'teto zero' : `${percentOf(now.total, cap)}% do teto`
        })`;
  const lines = [
    `CUSTOS · ${formatWhen(ctx.now, tz, ctx.now)}`,
    todayLine,
    `Ontem: ${formatMicros(before.total)}`,
    `No mês: ${formatMicros(inMonth.total)}`,
  ];
  if (now.byProvider.length > 0) {
    lines.push(
      `Hoje por fornecedor: ${now.byProvider
        .slice(0, 4)
        .map((r) => `${oneLine(r.provider, 30)} ${formatMicros(r.micros)}`)
        .join(' · ')}`,
    );
  }
  lines.push(
    'Custo de IA e de vídeo; anúncios e vendas entram com a integração de anúncios (sem dados ainda).',
  );
  return lines.join('\n');
}

export async function buildStatusText(db: Queryable, ctx: SummaryContext): Promise<string> {
  const tz = ctx.limits.ownerTimeZone;
  // Em sequência: quem chama pode estar dentro de uma transação, que é uma conexão só.
  const kill = await getKillswitch(db);
  const cards = await db.query<{ open: number; oldest: Date | null; next_expires: Date | null }>(
    `SELECT count(*)::int AS open, min(a.requested_at) AS oldest, min(a.expires_at) AS next_expires
       FROM approvals a JOIN proposals p ON p.id = a.proposal_id
      WHERE p.status = 'awaiting_approval'`,
  );
  const stages = await db.query<{ stage: string; n: number }>(
    `SELECT stage, count(*)::int AS n FROM products WHERE removed_at IS NULL GROUP BY stage`,
  );
  // O último aviso de saúde de cada componente: `degraded` sem um `recovered` depois é um problema aberto.
  const health = await db.query<{ component: string; type: string; detail: string }>(
    `SELECT DISTINCT ON (payload ->> 'component')
            payload ->> 'component' AS component, type, payload ->> 'detail' AS detail
       FROM events
      WHERE type IN ('health.degraded', 'health.recovered')
      ORDER BY payload ->> 'component', seq DESC`,
  );
  const today = localDate(ctx.now, tz);
  const todayBounds = dayBoundsUtc(today, tz);
  const costs = await costBetween(db, todayBounds.start, todayBounds.end);
  const yesterdayBounds = dayBoundsUtc(addDays(today, -1), tz);
  const yesterdayCosts = await costBetween(db, yesterdayBounds.start, yesterdayBounds.end);

  const lines = [`STATUS · ${formatWhen(ctx.now, tz, ctx.now)}`];
  lines.push(`Kill switch: nível ${kill.level} (${killswitchLabel(kill.level)})`);

  const open = cards.rows[0];
  if (!open || open.open === 0) {
    lines.push('Cartões abertos: nenhum');
  } else {
    const parts = [`Cartões abertos: ${open.open}`];
    if (open.oldest) parts.push(`o mais antigo espera há ${formatSpan(open.oldest, ctx.now)}`);
    if (open.next_expires) {
      parts.push(`o próximo vence ${formatWhen(open.next_expires, tz, ctx.now)}`);
    }
    lines.push(parts.join(' · '));
  }

  const perMacro = new Map<MacroStage, number>();
  let total = 0;
  for (const row of stages.rows) {
    const macro = MACRO_STAGE_OF[row.stage as keyof typeof MACRO_STAGE_OF];
    if (macro === undefined) continue;
    perMacro.set(macro, (perMacro.get(macro) ?? 0) + row.n);
    total += row.n;
  }
  lines.push(
    total === 0
      ? 'Pipeline: nenhum produto'
      : `Pipeline (${total} produtos): ${MACRO_STAGES.filter((m) => (perMacro.get(m) ?? 0) > 0)
          .map((m) => `${MACRO_LABEL[m]} ${perMacro.get(m)}`)
          .join(' · ')}`,
  );

  const cap = ctx.limits.aiDailyCapCents;
  lines.push(
    `Custo de IA hoje: ${formatMicros(costs.total)}${
      cap === null ? '' : ` de ${formatUsd(cap)}`
    } · ontem ${formatMicros(yesterdayCosts.total)}`,
  );

  const degraded = health.rows.filter((r) => r.type === 'health.degraded');
  lines.push(
    degraded.length === 0
      ? 'Saúde: tudo normal'
      : `Saúde: atenção em ${degraded
          .map((r) => `${oneLine(r.component, 30)} (${oneLine(r.detail ?? '', 80)})`)
          .join('; ')}`,
  );
  lines.push('Vendas e anúncios: sem dados ainda (chegam com a integração de anúncios).');
  return lines.join('\n');
}
