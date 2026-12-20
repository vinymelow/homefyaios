/**
 * O planejador `channels.outbound` (T-405 e T-406; ADR-039 pontos 4, 6 e 7; M12: ADR-054 ponto 6; RECONCILIATION G-78 e G-79; INV-003, INV-014, INV-025):
 * decide SE, QUANDO e O QUÊ avisar ao dono pelo WhatsApp. Roda no `alfred-api` (que já tem o motor de políticas, o papel `api_rw`
 * e tudo o que o cartão mostra). Só GRAVA na caixa de saída (`enqueueOwnerMessage`, com uma `dedupe_key` única por aviso): quem
 * envia é o X3, no executor, e o `alfred-scheduler` não ganha privilégio nenhum.
 *
 * O evento só diz ONDE olhar: o planejador relê o cartão e o estado no banco. O mesmo evento tratado duas vezes não gera dois avisos.
 * O kill switch no nível 3 não congela este worker (G-82): o aviso do `PARAR` precisa chegar.
 *
 *  - `approval.requested`: o cartão vai agora, numa janela dos cartões, antes de vencer, ou fica só no Jarvis (`plan.ts`);
 *  - `approval.decided`: decidido em OUTRO canal, o cartão que o WhatsApp mostrou recebe "Decidido no Jarvis: aprovado" (paridade);
 *  - `approval.expired`: o cartão que o WhatsApp mostrou recebe "Venceu: nada foi feito";
 *  - `action.*`: "Pronto", "Falhou" ou "Revertido" (a falha sempre; o resto só se o dono acompanhava pelo WhatsApp);
 *  - `killswitch.changed` (subindo), `limit.breached` e `health.degraded` de componente essencial: CRÍTICOS, saem na hora;
 *  - `health.recovered`: "Normalizado", se o dono foi avisado do problema;
 *  - `policy.decided` com ALLOW de uma regra `auto_notice` (M12): "Automático: anúncio pausado…", com o como desfazer.
 * O aviso que não é crítico respeita o horário silencioso: dentro dele, espera o fim.
 */
import { parsePayload } from '@homefy/contracts';
import { withTransaction, type Pool, type PoolClient } from '@homefy/db';
import type { ChannelsConfig } from '../config';
import { loadEvent, type EventJob, type StoredEvent } from '../ledger/event-job';
import { noopLogger, type Logger } from '../lib/logger';
import type { JobQueue } from '../lib/queue';
import { defineWorker } from '../lib/worker';
import { getApprovalCard } from '../policy/cards';
import type { PolicyEngine } from '../policy/engine';
import { WHATSAPP_KILLSWITCH_REASON } from './commands';
import { formatCard } from './format';
import type { ChannelLimits } from './limits';
import {
  actionFailedNotice,
  socialReplyFailedNotice,
  actionRolledBackNotice,
  actionSucceededNotice,
  autoAllowedNotice,
  decidedElsewhereNotice,
  expiredNotice,
  healthDegradedAlert,
  healthRecoveredAlert,
  isEssentialComponent,
  killswitchAlert,
  limitAlert,
} from './notices';
import { enqueueOwnerMessage, type OwnerMessage } from './outbox';
import { afterQuietHours, planCardPush } from './plan';
import { CHANNEL_QUEUES } from './queues';
import { cardsPerDay } from './quota';

export interface PlannerDeps {
  /** Pool do papel `api_rw`: lê tudo o que o cartão mostra e grava na caixa de saída. */
  pool: Pool;
  jobs: JobQueue;
  engine: PolicyEngine;
  limits: ChannelLimits;
  channels: ChannelsConfig;
  /** Quanto "adiar" empurra o prazo (`APPROVAL_DEFER_HOURS`), para o texto do cartão. */
  deferHours: number;
  logger?: Logger;
  /** O "agora" do planejamento (cota, janelas, silêncio). Os testes o fixam. */
  clock?: () => Date;
  pollingIntervalSeconds?: number;
}

/** O que o planejador fez com um evento, em uma palavra (log e testes). */
export type PlannerOutcome =
  | 'ignored'
  | `card:${'now' | 'at'}:${string}`
  | `jarvis_only:${string}`
  | 'sent_elsewhere_notice'
  | 'expired_notice'
  | 'action_notice'
  | 'alert'
  | 'recovered_notice'
  | 'auto_notice'
  | 'nothing_to_say';

interface Ctx extends PlannerDeps {
  tx: PoolClient;
  now: Date;
  event: StoredEvent;
}

const cardContext = (ctx: Ctx) => ({
  timeZone: ctx.limits.ownerTimeZone,
  now: ctx.now,
  deferHours: ctx.deferHours,
  strongAboveCents: ctx.engine.strongAboveCents,
});

/** O dono viu o cartão no WhatsApp (o X3 o enviou)? Sem isso, não há o que "corrigir" nem "completar" lá. */
async function cardWasSent(tx: PoolClient, approvalId: string): Promise<boolean> {
  const { rowCount } = await tx.query(
    `SELECT 1 FROM messages
      WHERE direction = 'out' AND kind = 'card' AND status = 'sent' AND approval_id = $1 LIMIT 1`,
    [approvalId],
  );
  return (rowCount ?? 0) > 0;
}

/** Aviso que não é crítico: espera o fim do horário silencioso, se for o caso. */
function quietAware(ctx: Ctx, message: Omit<OwnerMessage, 'sendAfter'>): OwnerMessage {
  const sendAfter = afterQuietHours(ctx.now, ctx.limits, ctx.channels.quietHoursOff);
  return { ...message, sendAfter };
}

const enqueue = (ctx: Ctx, message: OwnerMessage) =>
  enqueueOwnerMessage(ctx.tx, ctx.jobs, message, ctx.now);

async function onApprovalRequested(ctx: Ctx): Promise<PlannerOutcome> {
  const payload = parsePayload('approval.requested', ctx.event.payload);
  const card = await getApprovalCard(ctx.tx, payload.shortCode, ctx.engine);
  if (card === null || card.status !== 'awaiting_approval') return 'nothing_to_say'; // já decidido/vencido: não há o que pedir

  // Dois cartões planejados ao mesmo tempo contariam a cota do mesmo jeito: a trava serializa só esta decisão.
  await ctx.tx.query(`SELECT pg_advisory_xact_lock(hashtextextended('channels:card-quota', 0))`);
  const used = await cardsPerDay(ctx.tx, ctx.limits.ownerTimeZone, ctx.now);
  const plan = planCardPush({
    now: ctx.now,
    expiresAt: new Date(card.expiresAt),
    critical: card.risk === 'high',
    wantsWhatsapp: payload.channels.includes('whatsapp'),
    limits: ctx.limits,
    expiryLeadMinutes: ctx.channels.expiryLeadMinutes,
    usedOnDay: (day) => used.get(day) ?? 0,
    quietHoursOff: ctx.channels.quietHoursOff,
  });
  if (plan.kind === 'jarvis_only') return `jarvis_only:${plan.reason}`;

  await enqueue(ctx, {
    kind: 'card',
    severity: card.risk === 'high' ? 'critical' : 'normal',
    body: formatCard(card, cardContext(ctx)),
    dedupeKey: `card:${card.approvalId}`,
    approvalId: card.approvalId,
    sendAfter: plan.kind === 'at' ? plan.at : null,
  });
  return `card:${plan.kind}:${plan.reason}`;
}

async function onApprovalDecided(ctx: Ctx): Promise<PlannerOutcome> {
  const payload = parsePayload('approval.decided', ctx.event.payload);
  // Decidido pelo próprio WhatsApp: a resposta do worker de entrada já disse (e repetir seria barulho).
  if (payload.via === 'whatsapp') return 'nothing_to_say';
  if (!(await cardWasSent(ctx.tx, ctx.event.subject_id))) return 'nothing_to_say';
  const card = await getApprovalCard(ctx.tx, payload.shortCode, ctx.engine);
  await enqueue(ctx, {
    kind: 'reply',
    body: decidedElsewhereNotice(
      payload.shortCode,
      card?.product?.title,
      payload.decision,
      payload.via,
    ),
    dedupeKey: `decided:${ctx.event.id}`,
    approvalId: ctx.event.subject_id,
    sendAfter: null, // o dono acabou de decidir: está acordado
  });
  return 'sent_elsewhere_notice';
}

async function onApprovalExpired(ctx: Ctx): Promise<PlannerOutcome> {
  const payload = parsePayload('approval.expired', ctx.event.payload);
  if (!(await cardWasSent(ctx.tx, ctx.event.subject_id))) return 'nothing_to_say';
  const card = await getApprovalCard(ctx.tx, payload.shortCode, ctx.engine);
  await enqueue(
    ctx,
    quietAware(ctx, {
      kind: 'alert',
      body: expiredNotice(payload.shortCode, card?.product?.title),
      dedupeKey: `expired:${ctx.event.subject_id}`,
      approvalId: ctx.event.subject_id,
    }),
  );
  return 'expired_notice';
}

const SOCIAL_REPLY = 'social.comment_reply';

async function onAction(ctx: Ctx): Promise<PlannerOutcome> {
  const type = ctx.event.type as 'action.succeeded' | 'action.failed' | 'action.rolled_back';
  const { rows } = await ctx.tx.query<{
    action_type: string;
    approval_id: string | null;
    short_code: number | null;
    decided_via: string | null;
  }>(
    `SELECT p.action_type, ap.id AS approval_id, ap.short_code, ap.decided_via
       FROM actions a
       JOIN proposals p ON p.id = a.proposal_id
       LEFT JOIN approvals ap ON ap.proposal_id = p.id
      WHERE a.id = $1`,
    [ctx.event.subject_id],
  );
  const action = rows[0];
  if (!action) return 'nothing_to_say';

  const card =
    action.short_code === null
      ? null
      : await getApprovalCard(ctx.tx, action.short_code, ctx.engine);
  const title = card?.product?.title;
  const watching =
    action.approval_id !== null &&
    (action.decided_via === 'whatsapp' ||
      action.decided_via === 'voice' ||
      (await cardWasSent(ctx.tx, action.approval_id)));

  let body: string;
  if (
    type === 'action.failed' &&
    action.action_type === SOCIAL_REPLY &&
    action.approval_id === null
  ) {
    // O direct do comentário (M15; ADR-073 ponto 6): podem ser centenas por dia, então UM aviso de falha por dia (no fuso do dono). O resto fica
    // no Ledger e na tela; o dono não recebe uma mensagem por comentário.
    const day = new Intl.DateTimeFormat('en-CA', { timeZone: ctx.limits.ownerTimeZone }).format(
      ctx.now,
    );
    await enqueue(
      ctx,
      quietAware(ctx, {
        kind: 'alert',
        body: socialReplyFailedNotice(parsePayload('action.failed', ctx.event.payload).error),
        dedupeKey: `social-reply-failed:${day}`,
      }),
    );
    return 'action_notice';
  }
  if (type === 'action.failed') {
    // A falha o dono precisa saber, tenha ele acompanhado pelo WhatsApp ou não.
    const payload = parsePayload('action.failed', ctx.event.payload);
    body = actionFailedNotice(action.action_type, action.short_code, title, payload.error);
  } else if (!watching) {
    return 'nothing_to_say';
  } else if (type === 'action.succeeded') {
    body = actionSucceededNotice(action.action_type, action.short_code, title);
  } else {
    body = actionRolledBackNotice(action.short_code, title);
  }
  await enqueue(
    ctx,
    quietAware(ctx, {
      kind: 'alert',
      body,
      dedupeKey: `action:${ctx.event.id}`,
      ...(action.approval_id === null ? {} : { approvalId: action.approval_id }),
    }),
  );
  return 'action_notice';
}

async function onKillswitch(ctx: Ctx): Promise<PlannerOutcome> {
  const payload = parsePayload('killswitch.changed', ctx.event.payload);
  // Só quando SOBE: baixar é o dono no Jarvis, que já sabe. E se foi ele mesmo pelo WhatsApp, ele já recebeu a confirmação.
  if (payload.to <= payload.from || payload.reason === WHATSAPP_KILLSWITCH_REASON) {
    return 'nothing_to_say';
  }
  await enqueue(ctx, {
    kind: 'alert',
    severity: 'critical',
    body: killswitchAlert(payload.from, payload.to, payload.reason),
    dedupeKey: `alert:${ctx.event.id}`,
  });
  return 'alert';
}

async function onLimit(ctx: Ctx): Promise<PlannerOutcome> {
  const payload = parsePayload('limit.breached', ctx.event.payload);
  await enqueue(ctx, {
    kind: 'alert',
    severity: 'critical',
    body: limitAlert(payload.limitKey, payload.value, payload.observed),
    dedupeKey: `alert:${ctx.event.id}`,
  });
  return 'alert';
}

/** A chave de um aviso de saúde: o componente codificado, para `:` e afins não confundirem a leitura (`health-degraded:<c>:<id>`). */
const healthKey = (kind: 'degraded' | 'recovered', component: string, eventId: string): string =>
  `health-${kind}:${encodeURIComponent(component)}:${eventId}`;

async function onHealthDegraded(ctx: Ctx): Promise<PlannerOutcome> {
  const payload = parsePayload('health.degraded', ctx.event.payload);
  if (!isEssentialComponent(payload.component)) return 'nothing_to_say'; // os outros ficam só no Jarvis
  await enqueue(ctx, {
    kind: 'alert',
    severity: 'critical',
    body: healthDegradedAlert(payload.component, payload.detail),
    dedupeKey: healthKey('degraded', payload.component, ctx.event.id),
  });
  return 'alert';
}

async function onHealthRecovered(ctx: Ctx): Promise<PlannerOutcome> {
  const payload = parsePayload('health.recovered', ctx.event.payload);
  // Só diz "normalizado" se o último aviso daquele componente foi de problema (o dono precisa saber que passou).
  const encoded = encodeURIComponent(payload.component);
  const { rows } = await ctx.tx.query<{ dedupe_key: string }>(
    `SELECT dedupe_key FROM messages
      WHERE direction = 'out' AND kind = 'alert'
        AND split_part(dedupe_key, ':', 1) IN ('health-degraded', 'health-recovered')
        AND split_part(dedupe_key, ':', 2) = $1
      ORDER BY created_at DESC, id DESC LIMIT 1`,
    [encoded],
  );
  if (!rows[0]?.dedupe_key.startsWith('health-degraded:')) return 'nothing_to_say';
  await enqueue(
    ctx,
    quietAware(ctx, {
      kind: 'alert',
      body: healthRecoveredAlert(payload.component, payload.detail),
      dedupeKey: healthKey('recovered', payload.component, ctx.event.id),
    }),
  );
  return 'recovered_notice';
}

/**
 * A política LIBEROU sozinha uma ação cuja regra pede aviso (`auto_notice`; M12, ADR-054 ponto 6): "Automático: anúncio pausado…", com o como
 * desfazer. Só as regras marcadas avisam (as liberações de IA dentro dos tetos seguem em silêncio); negar e pedir o dono têm os seus próprios avisos.
 */
async function onPolicyDecided(ctx: Ctx): Promise<PlannerOutcome> {
  const payload = parsePayload('policy.decided', ctx.event.payload);
  if (payload.decision !== 'ALLOW' || !ctx.engine.autoNoticeFor(payload.ruleIds[0]))
    return 'ignored';
  const { rows } = await ctx.tx.query<{ action_type: string; title: string | null }>(
    `SELECT p.action_type, pr.title
       FROM proposals p
       LEFT JOIN workflow_runs r ON r.id = p.run_id
       LEFT JOIN products pr ON pr.id::text = COALESCE(p.target ->> 'productId', r.subject_id)
      WHERE p.id = $1`,
    [payload.proposalId],
  );
  const proposal = rows[0];
  if (!proposal) return 'nothing_to_say';
  await enqueue(
    ctx,
    quietAware(ctx, {
      kind: 'alert',
      body: autoAllowedNotice(proposal.action_type, proposal.title, payload.ruleIds[0] ?? 'E3'),
      dedupeKey: `auto:${payload.proposalId}`,
    }),
  );
  return 'auto_notice';
}

/** Trata UM evento do Ledger. Idempotente: a `dedupe_key` de cada aviso é única no banco. */
export async function handleOutboundEvent(
  deps: PlannerDeps,
  eventId: string,
): Promise<PlannerOutcome> {
  const event = await loadEvent(deps.pool, eventId);
  const now = (deps.clock ?? (() => new Date()))();
  return withTransaction(deps.pool, async (tx): Promise<PlannerOutcome> => {
    const ctx: Ctx = { ...deps, tx, now, event };
    switch (event.type) {
      case 'approval.requested':
        return onApprovalRequested(ctx);
      case 'approval.decided':
        return onApprovalDecided(ctx);
      case 'approval.expired':
        return onApprovalExpired(ctx);
      case 'action.succeeded':
      case 'action.failed':
      case 'action.rolled_back':
        return onAction(ctx);
      case 'killswitch.changed':
        return onKillswitch(ctx);
      case 'limit.breached':
        return onLimit(ctx);
      case 'health.degraded':
        return onHealthDegraded(ctx);
      case 'health.recovered':
        return onHealthRecovered(ctx);
      case 'policy.decided':
        return onPolicyDecided(ctx);
      default:
        return 'ignored';
    }
  });
}

export async function registerPlannerWorker(deps: PlannerDeps): Promise<void> {
  const log = deps.logger ?? noopLogger;
  await defineWorker<EventJob>({
    name: 'channels-outbound',
    queue: CHANNEL_QUEUES.outbound,
    jobs: deps.jobs,
    db: deps.pool,
    logger: log,
    ...(deps.pollingIntervalSeconds === undefined
      ? {}
      : { pollingIntervalSeconds: deps.pollingIntervalSeconds }),
    freezeAtLevel: null, // lista fechada (G-82): o aviso do `PARAR` e dos limites precisa sair com tudo parado
    handler: async (job) => {
      const outcome = await handleOutboundEvent(deps, job.data.eventId);
      log.info(
        { evento: job.data.type, resultado: outcome },
        'evento tratado pelo planejador de avisos',
      );
    },
  });
}
