/**
 * O briefing da manhã (08:30) e o da noite (20:00), no relógio do dono (T-407; ADR-039 ponto 9; RECONCILIATION G-83; Manual dos
 * Agentes §5.1). Montado por CÓDIGO a partir do banco: nenhum número vem de fora dele, cada um aparece ao lado da comparação que
 * existe, e o que ainda não tem dado diz "sem dados" (vendas e gasto de anúncios chegam com o M6) em vez de inventar. O A0 com modelo
 * só entra em texto livre, quando houver a chave da Anthropic, e continua sem poder aprovar nada.
 *
 * Formato: a linha do dia; no máximo cinco marcadores, nesta ordem (o que precisa do dono, o que deu errado, o que melhorou, o que
 * está rodando, o custo de IA de hoje contra o teto); e a última linha com os cartões abertos, do mais antigo ao mais novo. Os
 * cartões que ficaram fora do WhatsApp (cota, silêncio) entram aqui como uma linha curta: código, o quê e o prazo. O briefing da
 * MANHÃ só informa (D-12, T-411): o dono está no expediente, então ele lista o que espera e diz quando os cartões chegam, sem pedir
 * decisão nem ensinar comando; o da noite é o que pede.
 *
 * O `DailyScheduler` (no `alfred-scheduler`) só marca a hora e enfileira `channels.briefing`; quem compõe e grava na caixa de saída é
 * o `alfred-api`, na mesma transação do `briefing.sent`. Um briefing que chega atrasado demais (o scheduler caiu) é descartado:
 * um briefing da manhã às 14:00, ou às 03:00, é pior que nenhum (INV-011). O mesmo tipo no mesmo dia nunca sai duas vezes.
 */
import {
  addDays,
  dayBoundsUtc,
  isQuietHours,
  localDate,
  parseHm,
  parseLocalDate,
} from '@homefy/core';
import { getKillswitch, withTransaction, type Pool, type Queryable } from '@homefy/db';
import { SOCIAL_SKIP_REASONS, type SocialSkipReason } from '@homefy/contracts/social';
import type { ChannelsConfig } from '../config';
import type { DailySchedule } from '../jobs/daily';
import { emit } from '../ledger/emit';
import { noopLogger, type Logger } from '../lib/logger';
import type { JobQueue } from '../lib/queue';
import type { SocialConfig } from '../social/config';
import { defineWorker } from '../lib/worker';
import { actionLabel, formatMicros, formatSpan, formatUsd, formatWhen, oneLine } from './format';
import type { ChannelLimits } from './limits';
import { enqueueOwnerMessage } from './outbox';
import { CHANNEL_QUEUES } from './queues';
import { costBetween, killswitchLabel, percentOf } from './summaries';

export type BriefingKind = 'morning' | 'evening';

/** Até as 12:00 (exclusive) o briefing é da manhã; de lá em diante, da noite. */
export const briefingKindOf = (hm: string): BriefingKind =>
  parseHm(hm) < 12 * 60 ? 'morning' : 'evening';

/**
 * As ocorrências diárias dos briefings: uma por janela de `knowledge/ops/channels.yaml`, no relógio de parede do fuso do dono (o
 * horário de verão muda o UTC, nunca o 08:30). O nome é a chave de `scheduled_runs`: `briefing.0830` e `briefing.2000`.
 */
export const briefingSchedules = (
  limits: Pick<ChannelLimits, 'briefingTimes' | 'ownerTimeZone'>,
): DailySchedule[] =>
  limits.briefingTimes.map((at) => ({
    name: `briefing.${at.replace(':', '')}`,
    at,
    timeZone: limits.ownerTimeZone,
    queue: CHANNEL_QUEUES.briefing,
    data: { kind: briefingKindOf(at) },
  }));

/** A janela olhada para "deu errado" e "melhorou": as últimas 12 h (um briefing e meio antes do anterior). */
const WINDOW_MS = 12 * 3_600_000;
/** Quantos itens uma lista mostra antes de dizer "e mais N": o briefing precisa caber numa tela de celular. */
const MAX_LISTED = 3;
/** Quantos códigos a última linha lista. */
const MAX_CODES = 12;

export interface OpenCard {
  code: number;
  action: string;
  product: string | null;
  expiresAt: Date;
  requestedAt: Date;
  /** O cartão já foi (ou está para ser) mandado ao dono pelo WhatsApp. */
  onWhatsapp: boolean;
}

export interface BriefingData {
  kind: BriefingKind;
  now: Date;
  timeZone: string;
  killswitchLevel: number;
  cards: OpenCard[];
  failures: { count: number; before: number; examples: string[] };
  blockedProducts: number;
  degraded: string[];
  succeeded: { count: number; before: number };
  running: { count: number; products: string[] };
  costMicros: { today: number; yesterday: number };
  /** O teto diário de custo de IA, em centavos (`null`: ainda não definido pelo dono). */
  capCents: number | null;
  /** As janelas dos cartões (`HH:MM` no fuso do dono): o briefing da manhã diz a partir de quando os cartões chegam. */
  cardWindows: readonly string[];
  /** A retro da semana que o A8 acabou de gravar (M7; só o briefing da manhã a usa); `null` sem retro recente. */
  retro: { from: string; to: string; note: readonly string[] } | null;
  /** As DMs do comentário `I WANT` de ONTEM (M15; T-1610; só o briefing da manhã); `null` na noite e sem nada para contar. */
  social: SocialBriefing | null;
}

/** O que o briefing da manhã diz das DMs (ADR-073: "quantas saíram ontem e se alguma falhou"). Dia = calendário do dono. */
export interface SocialBriefing {
  sent: number;
  /** As enviadas anteontem: a comparação que existe. */
  sentBefore: number;
  /** As que não saíram ontem, por motivo. */
  skippedBy: Partial<Record<SocialSkipReason, number>>;
  /** A mesma falha em `briefing_repeat_days` dias seguidos ou mais, até ontem: motivo e quantos dias. */
  repeating: { reason: SocialSkipReason; days: number }[];
}

/**
 * Os motivos que contam como falha que se repete. `no_link` fica de fora: é alguém pedindo num post que o dono não ligou, não um defeito
 * (e aparece na lista de ontem do mesmo jeito).
 */
const SOCIAL_FAILURES: readonly SocialSkipReason[] = SOCIAL_SKIP_REASONS.filter(
  (r) => r !== 'no_link',
);

/** Por que a DM não saiu, na voz do dono: o vocabulário da tela Social do Jarvis (`lib/social-labels.ts`), mais curto para o WhatsApp. */
export const SOCIAL_SKIP_TEXT: Record<SocialSkipReason, string> = {
  no_link: 'post sem ligação',
  too_old: 'comentário antigo demais',
  daily_cap: 'teto do dia',
  credential_missing: 'sem token de envio',
  meta_rejected: 'a Meta recusou',
  meta_unexpected: 'resposta estranha da Meta',
};

/** Até quantos dias para trás o briefing procura uma falha que se repete. */
const SOCIAL_STREAK_LOOKBACK_DAYS = 14;

/** A retro vale para o briefing por este tempo: ela é gravada na madrugada de segunda e o briefing sai às 08:30 em Portugal. */
const RETRO_FRESH_MS = 36 * 3_600_000;

/** Lê o banco (só leitura, em sequência: quem chama pode estar numa transação, que é uma conexão só). */
export async function gatherBriefing(
  db: Queryable,
  options: {
    kind: BriefingKind;
    now: Date;
    limits: Pick<ChannelLimits, 'ownerTimeZone' | 'aiDailyCapCents' | 'cardWindows'>;
    /** Sem ele (o status falado da voz), as DMs não são lidas: `social` sai `null`. O briefing de verdade sempre o passa. */
    social?: Pick<SocialConfig, 'briefing_repeat_days'>;
  },
): Promise<BriefingData> {
  const { now } = options;
  const tz = options.limits.ownerTimeZone;
  const since = new Date(now.getTime() - WINDOW_MS);
  const sincePrevious = new Date(now.getTime() - 2 * WINDOW_MS);

  const kill = await getKillswitch(db);
  const cards = await db.query<{
    short_code: number;
    action_type: string;
    product_title: string | null;
    expires_at: Date;
    requested_at: Date;
    on_whatsapp: boolean;
  }>(
    `SELECT a.short_code, p.action_type, pr.title AS product_title, a.expires_at, a.requested_at,
            EXISTS (SELECT 1 FROM messages m
                     WHERE m.approval_id = a.id AND m.direction = 'out' AND m.kind = 'card'
                       AND m.status IN ('queued', 'sending', 'sent')) AS on_whatsapp
       FROM approvals a
       JOIN proposals p ON p.id = a.proposal_id
       LEFT JOIN workflow_runs r ON r.id = p.run_id
       LEFT JOIN products pr ON pr.id::text = COALESCE(p.target ->> 'productId', r.subject_id)
      WHERE p.status = 'awaiting_approval'
      ORDER BY a.requested_at, a.short_code`,
  );

  const failures = await db.query<{ n: number; before: number }>(
    `SELECT count(*) FILTER (WHERE finished_at >= $1)::int AS n,
            count(*) FILTER (WHERE finished_at >= $2 AND finished_at < $1)::int AS before
       FROM actions WHERE status = 'failed' AND finished_at >= $2`,
    [since, sincePrevious],
  );
  const failureExamples = await db.query<{
    action_type: string;
    error: string | null;
    short_code: number | null;
    title: string | null;
  }>(
    `SELECT p.action_type, a.error, ap.short_code, pr.title
       FROM actions a
       JOIN proposals p ON p.id = a.proposal_id
       LEFT JOIN approvals ap ON ap.proposal_id = p.id
       LEFT JOIN workflow_runs r ON r.id = p.run_id
       LEFT JOIN products pr ON pr.id::text = COALESCE(p.target ->> 'productId', r.subject_id)
      WHERE a.status = 'failed' AND a.finished_at >= $1
      ORDER BY a.finished_at DESC LIMIT 3`,
    [since],
  );
  const succeeded = await db.query<{ n: number; before: number }>(
    `SELECT count(*) FILTER (WHERE finished_at >= $1)::int AS n,
            count(*) FILTER (WHERE finished_at >= $2 AND finished_at < $1)::int AS before
       FROM actions WHERE status IN ('succeeded', 'rolled_back') AND finished_at >= $2`,
    [since, sincePrevious],
  );
  const blocked = await db.query<{ n: number }>(
    `SELECT count(*)::int AS n FROM products WHERE stage = 'BLOCKED' AND removed_at IS NULL`,
  );
  const health = await db.query<{ component: string; type: string }>(
    `SELECT DISTINCT ON (payload ->> 'component') payload ->> 'component' AS component, type
       FROM events WHERE type IN ('health.degraded', 'health.recovered')
      ORDER BY payload ->> 'component', seq DESC`,
  );
  const runs = await db.query<{ n: number }>(
    `SELECT count(*)::int AS n FROM workflow_runs WHERE state IN ('running', 'waiting')`,
  );
  const runProducts = await db.query<{ title: string }>(
    `SELECT DISTINCT pr.title
       FROM workflow_runs r JOIN products pr ON pr.id::text = r.subject_id
      WHERE r.state IN ('running', 'waiting') AND r.subject_type = 'product'
      ORDER BY pr.title LIMIT 3`,
  );

  // A retro da semana (M7, G-176): só a manhã a usa, e só se for recente. Os dias vêm do próprio relatório (calendário da loja).
  const retro =
    options.kind === 'morning'
      ? await db.query<{ content: { period: { from: string; to: string }; owner_note: string[] } }>(
          `SELECT content FROM insight_reports
            WHERE kind = 'weekly_retro' AND created_at >= $1 ORDER BY created_at DESC LIMIT 1`,
          [new Date(now.getTime() - RETRO_FRESH_MS)],
        )
      : null;
  const retroRow = retro?.rows[0]?.content;

  const today = localDate(now, tz);
  const todayBounds = dayBoundsUtc(today, tz);
  const yesterdayBounds = dayBoundsUtc(addDays(today, -1), tz);
  const costToday = await costBetween(db, todayBounds.start, todayBounds.end);
  const costYesterday = await costBetween(db, yesterdayBounds.start, yesterdayBounds.end);
  const social =
    options.kind === 'morning' && options.social !== undefined
      ? await gatherSocial(db, { today, tz, repeatDays: options.social.briefing_repeat_days })
      : null;

  return {
    kind: options.kind,
    now,
    timeZone: tz,
    killswitchLevel: kill.level,
    cards: cards.rows.map((r) => ({
      code: r.short_code,
      action: r.action_type,
      product: r.product_title,
      expiresAt: r.expires_at,
      requestedAt: r.requested_at,
      onWhatsapp: r.on_whatsapp,
    })),
    failures: {
      count: failures.rows[0]?.n ?? 0,
      before: failures.rows[0]?.before ?? 0,
      examples: failureExamples.rows.map((r) => {
        const tag = r.short_code === null ? '' : `#${r.short_code} `;
        const what = r.title ? `${tag}· ${oneLine(r.title, 40)}` : `${tag}${r.action_type}`.trim();
        return `${what.replace(/^· /, '')}: ${oneLine(r.error ?? 'sem detalhe', 80)}`;
      }),
    },
    blockedProducts: blocked.rows[0]?.n ?? 0,
    degraded: health.rows.filter((r) => r.type === 'health.degraded').map((r) => r.component),
    succeeded: { count: succeeded.rows[0]?.n ?? 0, before: succeeded.rows[0]?.before ?? 0 },
    running: { count: runs.rows[0]?.n ?? 0, products: runProducts.rows.map((r) => r.title) },
    costMicros: { today: costToday.total, yesterday: costYesterday.total },
    capCents: options.limits.aiDailyCapCents,
    cardWindows: options.limits.cardWindows,
    retro: retroRow
      ? { from: retroRow.period.from, to: retroRow.period.to, note: retroRow.owner_note }
      : null,
    social,
  };
}

/**
 * As DMs de ontem e de anteontem (`social_messages.created_at`, no dia do dono, como o teto diário) e as falhas que se repetem. `sending`
 * não entra: ainda não é nem enviada nem pulada. Sem nada para contar (nenhuma DM, nenhum pulo, nenhuma repetição), `null`: o briefing
 * não ganha uma linha vazia.
 */
async function gatherSocial(
  db: Queryable,
  options: { today: string; tz: string; repeatDays: number },
): Promise<SocialBriefing | null> {
  const { today, tz } = options;
  const yesterday = dayBoundsUtc(addDays(today, -1), tz);
  const before = dayBoundsUtc(addDays(today, -2), tz);
  const counts = await db.query<{
    status: 'sent' | 'skipped';
    reason: SocialSkipReason | null;
    n: number;
    current: boolean;
  }>(
    `SELECT status, skip_reason AS reason, count(*)::int AS n, created_at >= $2 AS current
       FROM social_messages
      WHERE created_at >= $1 AND created_at < $3 AND status IN ('sent', 'skipped')
      GROUP BY 1, 2, 4`,
    [before.start, yesterday.start, yesterday.end],
  );
  let sent = 0;
  let sentBefore = 0;
  const skippedBy: Partial<Record<SocialSkipReason, number>> = {};
  for (const row of counts.rows) {
    if (row.status === 'sent') {
      if (row.current) sent += row.n;
      else sentBefore += row.n;
    } else if (row.current && row.reason !== null) {
      skippedBy[row.reason] = (skippedBy[row.reason] ?? 0) + row.n;
    }
  }

  // Os dias (do dono) em que cada falha apareceu, nas últimas duas semanas até ontem; a sequência conta de ontem para trás.
  const from = dayBoundsUtc(addDays(today, -SOCIAL_STREAK_LOOKBACK_DAYS), tz).start;
  const days = await db.query<{ reason: SocialSkipReason; day: string }>(
    `SELECT DISTINCT skip_reason AS reason, to_char(created_at AT TIME ZONE $3, 'YYYY-MM-DD') AS day
       FROM social_messages
      WHERE status = 'skipped' AND skip_reason = ANY($4::text[]) AND created_at >= $1 AND created_at < $2`,
    [from, yesterday.end, tz, SOCIAL_FAILURES],
  );
  const seen = new Set(days.rows.map((r) => `${r.reason}:${r.day}`));
  const repeating: SocialBriefing['repeating'] = [];
  for (const reason of SOCIAL_FAILURES) {
    let streak = 0;
    while (
      streak < SOCIAL_STREAK_LOOKBACK_DAYS &&
      seen.has(`${reason}:${addDays(today, -1 - streak)}`)
    ) {
      streak += 1;
    }
    if (streak >= options.repeatDays) repeating.push({ reason, days: streak });
  }

  const skipped = Object.values(skippedBy).reduce((sum, n) => sum + n, 0);
  if (sent === 0 && sentBefore === 0 && skipped === 0 && repeating.length === 0) return null;
  return { sent, sentBefore, skippedBy, repeating };
}

/** `2026-10-19` → `19/10`. */
const dayMonth = (day: string): string => `${day.slice(8, 10)}/${day.slice(5, 7)}`;

const plural = (n: number, one: string, many: string): string => `${n} ${n === 1 ? one : many}`;

/** Uma lista curta, com "e mais N" quando passa do teto. */
function listed(items: readonly string[], max = MAX_LISTED): string {
  if (items.length <= max) return items.join('; ');
  return `${items.slice(0, max).join('; ')}; e mais ${items.length - max}`;
}

/** O texto do briefing: função PURA dos dados (o mesmo dado dá o mesmo texto). */
export function renderBriefing(data: BriefingData): string {
  const tz = data.timeZone;
  const lines: string[] = [];
  // A primeira linha é o lugar das vendas e do gasto de anúncios. Na manhã que tem a retro do A8 ela traz a semana (três frases curtas); sem retro,
  // diz que ainda não há dado (nada inventado).
  const retro = data.kind === 'morning' ? data.retro : null;
  const opening = retro
    ? `Semana de ${dayMonth(retro.from)} a ${dayMonth(retro.to)}: ${oneLine(retro.note.join(' '), 260)}`
    : 'Vendas e gasto de anúncios: sem dados ainda (chegam com a integração de anúncios).';
  lines.push(`${data.kind === 'morning' ? 'Bom dia' : 'Boa noite'}. ${opening}`);

  // 1. O que precisa do dono — os cartões fora do WhatsApp entram como linha curta (código, o quê, prazo). De manhã o briefing só
  // INFORMA (D-12): lista o que espera e diz a partir de quando os cartões chegam, sem pedir decisão nem ensinar o comando.
  if (data.cards.length === 0) {
    lines.push('• Precisa de você: nada pendente.');
  } else if (data.kind === 'morning') {
    const short = data.cards.map((c) => {
      const what = `${actionLabel(c.action)}${c.product ? ` · ${oneLine(c.product, 30)}` : ''}`;
      return `#${c.code} ${what} (vence ${formatWhen(c.expiresAt, tz, data.now)})`;
    });
    const first = data.cardWindows[0];
    const arrive = first === undefined ? '' : `; os cartões chegam a partir das ${first}`;
    lines.push(
      `• Esperando você à noite: ${plural(data.cards.length, 'cartão aberto', 'cartões abertos')}${arrive}. ${listed(short)}`,
    );
  } else {
    const short = data.cards.map((c) => {
      const what = `${actionLabel(c.action)}${c.product ? ` · ${oneLine(c.product, 30)}` : ''}`;
      const where = c.onWhatsapp ? '' : `; só no Jarvis, escreva CARTAO ${c.code}`;
      return `#${c.code} ${what} (vence ${formatWhen(c.expiresAt, tz, data.now)}${where})`;
    });
    lines.push(
      `• Precisa de você: ${plural(data.cards.length, 'cartão aberto', 'cartões abertos')}. ${listed(short)}`,
    );
  }

  // 2. O que deu errado
  const wrong: string[] = [];
  if (data.killswitchLevel > 0) {
    wrong.push(
      `kill switch no nível ${data.killswitchLevel} (${killswitchLabel(data.killswitchLevel)})`,
    );
  }
  if (data.failures.count > 0) {
    wrong.push(
      `${plural(data.failures.count, 'ação falhou', 'ações falharam')} (antes: ${data.failures.before}): ${listed(data.failures.examples, 2)}`,
    );
  }
  if (data.blockedProducts > 0) {
    wrong.push(plural(data.blockedProducts, 'produto bloqueado', 'produtos bloqueados'));
  }
  if (data.degraded.length > 0)
    wrong.push(`atenção em ${data.degraded.map((c) => oneLine(c, 30)).join(', ')}`);
  // M15 (T-1610): as DMs que não saíram ontem, por motivo, e a falha que se repete (o mais grave primeiro: a repetição).
  const social = data.social;
  if (social) {
    for (const r of social.repeating) {
      wrong.push(`DM: "${SOCIAL_SKIP_TEXT[r.reason]}" se repete há ${r.days} dias`);
    }
    const reasons = SOCIAL_SKIP_REASONS.filter((r) => (social.skippedBy[r] ?? 0) > 0);
    if (reasons.length > 0) {
      const total = reasons.reduce((sum, r) => sum + (social.skippedBy[r] ?? 0), 0);
      const why = reasons.map((r) => `${SOCIAL_SKIP_TEXT[r]} ${social.skippedBy[r]}`).join(', ');
      wrong.push(`${plural(total, 'DM não saiu', 'DMs não saíram')} ontem (${why})`);
    }
  }
  if (wrong.length > 0) lines.push(`• Deu errado: ${wrong.join('; ')}.`);

  // 3. O que melhorou (com as DMs de ontem, quando houve: o número ao lado do de anteontem)
  const better: string[] = [];
  if (data.succeeded.count > 0) {
    better.push(
      `${plural(data.succeeded.count, 'ação concluída', 'ações concluídas')} nas últimas 12 h (antes: ${data.succeeded.before})`,
    );
  }
  if (social && (social.sent > 0 || social.sentBefore > 0)) {
    better.push(
      `${plural(social.sent, 'DM com o link', 'DMs com o link')} ontem (anteontem: ${social.sentBefore})`,
    );
  }
  if (better.length > 0) lines.push(`• Melhorou: ${better.join('; ')}.`);

  // 4. O que está rodando
  if (data.running.count > 0) {
    const names =
      data.running.products.length > 0
        ? `: ${data.running.products.map((t) => oneLine(t, 40)).join(', ')}`
        : '';
    lines.push(
      `• Em andamento: ${plural(data.running.count, 'execução', 'execuções')}${names} (sem histórico para comparar ainda).`,
    );
  }

  // 5. O custo de IA de hoje contra o teto
  const cap = data.capCents;
  lines.push(
    cap === null
      ? `• Custo de IA hoje: ${formatMicros(data.costMicros.today)} (sem teto diário definido) · ontem ${formatMicros(data.costMicros.yesterday)}.`
      : `• Custo de IA hoje: ${formatMicros(data.costMicros.today)} de ${formatUsd(cap)}${
          cap === 0 ? '' : ` (${percentOf(data.costMicros.today, cap)}%)`
        } · ontem ${formatMicros(data.costMicros.yesterday)}.`,
  );

  // Última linha: os cartões abertos, do mais antigo ao mais novo
  if (data.cards.length === 0) {
    lines.push('Nenhum cartão aberto.');
  } else {
    const oldest = data.cards[0] as OpenCard;
    const codes = data.cards.slice(0, MAX_CODES).map((c) => `#${c.code}`);
    const more = data.cards.length > MAX_CODES ? ` e mais ${data.cards.length - MAX_CODES}` : '';
    lines.push(
      `Cartões abertos: ${codes.join(', ')}${more} (o mais antigo espera há ${formatSpan(oldest.requestedAt, data.now)}).`,
    );
  }
  return lines.join('\n');
}

export interface BriefingDeps {
  /** Pool do papel `api_rw`: lê tudo o que o briefing mostra e grava na caixa de saída. */
  pool: Pool;
  jobs: JobQueue;
  limits: ChannelLimits;
  channels: ChannelsConfig;
  /** De `knowledge/ops/social.yaml`: quantos dias seguidos fazem uma falha de DM "se repetir" (T-1610). */
  social: Pick<SocialConfig, 'briefing_repeat_days'>;
  logger?: Logger;
  clock?: () => Date;
  pollingIntervalSeconds?: number;
}

export interface BriefingJob {
  kind: BriefingKind;
  /** O instante da ocorrência (ISO, UTC), posto pelo `DailyScheduler`. */
  dueAt: string;
}

export type BriefingOutcome =
  | { outcome: 'queued'; messageId: string; period: string }
  | { outcome: 'duplicate'; messageId: string; period: string }
  /** Atrasado demais ou dentro do silêncio: descartado, nada foi enviado nem gravado. */
  | { outcome: 'late' | 'quiet'; period: string };

/**
 * Monta e enfileira UM briefing. `force` (só a rota de teste) ignora a trava de atraso e do silêncio; a de duplicata vale sempre.
 */
export async function handleBriefing(
  deps: BriefingDeps,
  job: BriefingJob,
  options: { force?: boolean; day?: string } = {},
): Promise<BriefingOutcome> {
  const now = (deps.clock ?? (() => new Date()))();
  const tz = deps.limits.ownerTimeZone;
  const dueAt = new Date(job.dueAt);
  // O dia que o teste pede é uma data de calendário de verdade (2026-02-30 não é): vira o `period` da chave de duplicata.
  if (options.day !== undefined) parseLocalDate(options.day);
  const period = options.day ?? localDate(dueAt, tz);

  if (options.force !== true) {
    if (now.getTime() - dueAt.getTime() > deps.channels.briefingMaxLateMinutes * 60_000) {
      return { outcome: 'late', period };
    }
    if (!deps.channels.quietHoursOff && isQuietHours(now, deps.limits.quietHours, tz)) {
      return { outcome: 'quiet', period };
    }
  }

  return withTransaction(deps.pool, async (tx): Promise<BriefingOutcome> => {
    // Duas instâncias (ou um job repetido) não montam o mesmo briefing duas vezes.
    await tx.query(`SELECT pg_advisory_xact_lock(hashtextextended($1, 0))`, [
      `channels:briefing:${job.kind}:${period}`,
    ]);
    const text = renderBriefing(
      await gatherBriefing(tx, {
        kind: job.kind,
        now,
        limits: deps.limits,
        social: deps.social,
      }),
    );
    const queued = await enqueueOwnerMessage(
      tx,
      deps.jobs,
      { kind: 'briefing', body: text, dedupeKey: `briefing:${job.kind}:${period}` },
      now,
    );
    if (!queued.created) return { outcome: 'duplicate', messageId: queued.id, period };
    await emit(tx, {
      type: 'briefing.sent',
      subject: { type: 'briefing', id: `${job.kind}:${period}` },
      actor: 'system',
      payload: { kind: job.kind, period },
      idempotencyKey: `briefing:${job.kind}:${period}`,
    });
    return { outcome: 'queued', messageId: queued.id, period };
  });
}

export async function registerBriefingWorker(deps: BriefingDeps): Promise<void> {
  const log = deps.logger ?? noopLogger;
  await defineWorker<BriefingJob>({
    name: 'channels-briefing',
    queue: CHANNEL_QUEUES.briefing,
    jobs: deps.jobs,
    db: deps.pool,
    logger: log,
    ...(deps.pollingIntervalSeconds === undefined
      ? {}
      : { pollingIntervalSeconds: deps.pollingIntervalSeconds }),
    freezeAtLevel: null, // lista fechada (G-82): o briefing só lê e fala com o dono
    handler: async (job) => {
      const result = await handleBriefing(deps, job.data);
      log.info({ tipo: job.data.kind, ...result }, 'briefing tratado');
    },
  });
}
