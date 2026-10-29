/**
 * O cumprimento dos comandos do dono pelo WhatsApp (T-404; ADR-039 ponto 3; RECONCILIATION G-80, G-83, G-91; INV-004, INV-014,
 * INV-015, INV-025). Cada comando tem no máximo UM efeito e passa pelos MESMOS serviços que as rotas HTTP do Jarvis usam:
 * `PolicyEngine.decide` (que roda a política de novo e exige a passkey acima do valor), `raiseKillswitch` e `submitProduct`.
 * Nada aqui decide por conta própria, e nenhum modelo de linguagem lê a mensagem do dono (G-83).
 *
 * Pelo WhatsApp só se SOBE o kill switch, nunca se baixa (INV-015), e só se aprova até o valor que dispensa a passkey: acima dele
 * o motor recusa (`auth.recent_passkey_required`) e a resposta manda o dono para o Jarvis. A mensagem é dado; o que ela pede é o
 * que a gramática fechada de `parseOwnerCommand` entendeu, e o resto vira a lista de comandos.
 *
 * Tudo roda dentro da transação do worker (`inbound.ts`): o efeito, a resposta na caixa de saída e a marca "tratada" valem juntos
 * ou não valem. Uma recusa que o dono pode entender (cartão já decidido, prazo vencido...) vira resposta, não erro do job.
 */
import { ProductSubmitRequest, type ApprovalCard, type ParsedCommand } from '@homefy/contracts';
import { cardOffersAdjust } from '@homefy/contracts/proposals';
import { AppError } from '@homefy/core';
import { getKillswitch, raiseKillswitch, type PoolClient } from '@homefy/db';
import { getApprovalCard } from '../policy/cards';
import type { PolicyEngine } from '../policy/engine';
import { submitProduct } from '../products/submit';
import { reportFailure } from '../learning/feedback';
import { deliveriesOfProposal } from '../learning/proposal-delivery';
import type { RedoDeps } from '../learning/redo';
import { adjustRevision } from '../learning/adjust';
import type { JobQueue } from '../lib/queue';
import { afterApproval, formatCard, formatUsd, formatWhen, HELP_TEXT, oneLine } from './format';
import type { ChannelLimits } from './limits';
import { buildCostsText, buildStatusText, killswitchLabel } from './summaries';

export interface CommandContext {
  /** A transação do worker: o efeito do comando e a resposta valem juntos. */
  tx: PoolClient;
  engine: PolicyEngine;
  limits: ChannelLimits;
  now: Date;
  /** Quanto "adiar" empurra o prazo (`APPROVAL_DEFER_HOURS`), para o texto. */
  deferHours: number;
  /** A mensagem que está sendo tratada: o id da mensagem do dono que ela citou (a resposta a um cartão). */
  quotedExternalId: string | null;
  /** O que o "Reportar falha" precisa para pedir a versão seguinte (M11); `null`: a queixa é gravada e a próxima versão já a leva. */
  redo?: RedoDeps | null;
  /** A fila (o "Ajustar" de uma lição chama o Instrutor de novo por ela, M11). */
  jobs?: JobQueue | null;
}

export interface CommandResult {
  reply: string;
  /** Resumo curto do que aconteceu (vai em `messages.handled_note`): `approved:214`, `refused:approval.expired:214`. */
  note: string;
  /** O cartão a que a resposta se refere: citá-la responde esse cartão. */
  approvalId?: string;
  /** `critical` para a confirmação de um kill switch (é o aviso mais importante que existe). */
  severity?: 'normal' | 'critical';
}

/** O motivo gravado no Ledger quando o dono sobe o kill switch pelo WhatsApp (o planejador não repete o aviso: ele já recebeu a resposta). */
export const WHATSAPP_KILLSWITCH_REASON = 'pedido do dono pelo WhatsApp';

export type Attempt<T> = { ok: true; value: T } | { ok: false; error: AppError };

/** Recusas que o dono pode entender e corrigir; qualquer outro erro é falha de verdade e faz o job tentar de novo. */
const OWNER_FACING = new Set<AppError['kind']>([
  'validation',
  'not_found',
  'conflict',
  'forbidden',
]);

/**
 * Roda `fn` sob um ponto de salvamento: se ela recusar com um erro que o dono entende, desfaz o que ela tiver escrito e devolve o
 * erro para virar resposta; qualquer outro erro sobe (e a transação inteira, com ele, desfaz).
 */
export async function attempt<T>(tx: PoolClient, fn: () => Promise<T>): Promise<Attempt<T>> {
  await tx.query('SAVEPOINT owner_command');
  try {
    const value = await fn();
    await tx.query('RELEASE SAVEPOINT owner_command');
    return { ok: true, value };
  } catch (error) {
    if (error instanceof AppError && OWNER_FACING.has(error.kind)) {
      await tx.query('ROLLBACK TO SAVEPOINT owner_command');
      return { ok: false, error };
    }
    throw error;
  }
}

/** `#214 · Luminária X`: o código e o produto, em toda resposta de decisão (G-80, d). */
const tagOf = (code: number, card: ApprovalCard | null): string =>
  card?.product ? `#${code} · ${oneLine(card.product.title, 80)}` : `#${code}`;

type Target = { code: number } | { ask: string };

/**
 * Qual cartão a resposta quer dizer (G-80): o do código escrito; senão o da mensagem que o dono citou; senão o ÚNICO cartão aberto
 * que foi empurrado ao WhatsApp. Com zero ou vários, o Alfred pergunta em vez de adivinhar.
 */
async function resolveTarget(ctx: CommandContext, code: number | undefined): Promise<Target> {
  if (code !== undefined) return { code };
  if (ctx.quotedExternalId !== null) {
    const { rows } = await ctx.tx.query<{ short_code: number }>(
      `SELECT a.short_code FROM messages m JOIN approvals a ON a.id = m.approval_id
        WHERE m.direction = 'out' AND m.external_id = $1`,
      [ctx.quotedExternalId],
    );
    if (rows[0]) return { code: rows[0].short_code };
    return { ask: 'Não achei o cartão dessa mensagem. Responda com o código: "1 214".' };
  }
  const { rows } = await ctx.tx.query<{ short_code: number }>(
    `SELECT DISTINCT a.short_code
       FROM messages m
       JOIN approvals a ON a.id = m.approval_id
       JOIN proposals p ON p.id = a.proposal_id
      WHERE m.direction = 'out' AND m.kind = 'card' AND m.status = 'sent' AND p.status = 'awaiting_approval'
      ORDER BY a.short_code`,
  );
  if (rows.length === 1) return { code: (rows[0] as { short_code: number }).short_code };
  if (rows.length === 0) {
    return {
      ask: 'Não há cartão aberto aqui no WhatsApp. Responda com o código ("1 214") ou escreva STATUS.',
    };
  }
  const codes = rows.map((r) => `#${r.short_code}`);
  return {
    ask: `Qual cartão? Abertos aqui: ${codes.join(', ')}. Responda com o código, por exemplo "1 ${(rows[0] as { short_code: number }).short_code}".`,
  };
}

async function decideCard(
  ctx: CommandContext,
  command: Extract<ParsedCommand, { kind: 'decide_card' }>,
): Promise<CommandResult> {
  const target = await resolveTarget(ctx, command.code);
  if ('ask' in target) return { reply: target.ask, note: 'ask_card' };
  const { code } = target;

  const card = await getApprovalCard(ctx.tx, code, ctx.engine);
  if (card === null) return { reply: `Não existe o cartão #${code}.`, note: `no_card:${code}` };
  const tag = tagOf(code, card);
  const base = { approvalId: card.approvalId };
  // No cartão da lição, o 3 é "Ajustar" (não adia): o dono diz o que mudar.
  if (card.actionType === 'agent.apply_revision' && command.decision === 'defer') {
    return {
      ...base,
      reply: `Para ajustar a lição ${tag}, escreva: AJUSTAR ${code} <o que mudar>.`,
      note: `adjust_hint:${code}`,
    };
  }
  // Numa entrega (M12; ADR-055 §2), o 2 é "Ajustar" (não Rejeitar): o dono diz o que mudar e o agente refaz.
  if (cardOffersAdjust(card.actionType) && command.decision === 'reject') {
    return {
      ...base,
      reply: `Entregas não se rejeitam. Para ajustar ${tag}, escreva: AJUSTAR ${code} <o que mudar>.`,
      note: `adjust_hint:${code}`,
    };
  }

  const result = await attempt(ctx.tx, () =>
    ctx.engine.decide(
      { shortCode: code, decision: command.decision, note: '', via: 'whatsapp', strong: false },
      ctx.tx,
    ),
  );
  if (!result.ok) {
    if (result.error.code === 'auth.recent_passkey_required') {
      return {
        ...base,
        reply: `${tag}: o valor em risco (${formatUsd(card.moneyAtRiskCents)}) passa de ${formatUsd(ctx.engine.strongAboveCents)}. Para aprovar, use o Jarvis (passkey). Rejeitar e adiar você faz por aqui.`,
        note: `needs_passkey:${code}`,
      };
    }
    return {
      ...base,
      reply: `${result.error.message}${card.product ? ` (${oneLine(card.product.title, 80)})` : ''}`,
      note: `refused:${result.error.code}:${code}`,
    };
  }

  const decided = result.value;
  switch (decided.outcome) {
    case 'approved':
      return {
        ...base,
        reply: `Aprovado ${tag}. ${afterApproval(card.actionType, 'text')}`,
        note: `approved:${code}`,
      };
    case 'rejected':
      return { ...base, reply: `Rejeitado ${tag}. Nada será feito.`, note: `rejected:${code}` };
    case 'deferred':
      return {
        ...base,
        reply: `Adiado ${tag} por ${ctx.deferHours} h. Novo prazo: ${formatWhen(decided.expiresAt, ctx.limits.ownerTimeZone, ctx.now)}.`,
        note: `deferred:${code}`,
      };
    case 'voided':
      return {
        ...base,
        reply: `Sua aprovação de ${tag} foi anulada: ${decided.reason ?? 'a política não permite mais'}. Nada foi feito.`,
        note: `voided:${code}`,
      };
  }
}

async function showCard(
  ctx: CommandContext,
  command: Extract<ParsedCommand, { kind: 'show_card' }>,
): Promise<CommandResult> {
  const card = await getApprovalCard(ctx.tx, command.code, ctx.engine);
  if (card === null) {
    return { reply: `Não existe o cartão #${command.code}.`, note: `no_card:${command.code}` };
  }
  return {
    approvalId: card.approvalId,
    reply: formatCard(card, {
      timeZone: ctx.limits.ownerTimeZone,
      now: ctx.now,
      deferHours: ctx.deferHours,
      strongAboveCents: ctx.engine.strongAboveCents,
    }),
    note: `show_card:${command.code}`,
  };
}

async function submitProductCommand(
  ctx: CommandContext,
  command: Extract<ParsedCommand, { kind: 'submit_product' }>,
): Promise<CommandResult> {
  // Fornecedor = o domínio do link; mercado US; sem custo nem frete (o produto fica marcado, §13.2). G-91.
  const parsed = ProductSubmitRequest.safeParse({
    sourceUrl: command.url,
    supplier: new URL(command.url).hostname.replace(/^www\./, '').slice(0, 80),
    notes: command.notes,
  });
  if (!parsed.success) {
    return {
      reply: 'Esse link não serve para eu analisar. Mande "PRODUTO <link http(s)> <notas>".',
      note: 'bad_product_link',
    };
  }
  const result = await attempt(ctx.tx, () => submitProduct(ctx.tx, parsed.data));
  if (!result.ok) {
    return { reply: result.error.message, note: `refused:${result.error.code}` };
  }
  const { title, missingUnitCost } = result.value;
  return {
    reply:
      `Recebi o produto "${oneLine(title, 80)}". O Alfred já começou a análise e o cartão chega quando houver o que decidir.` +
      (missingUnitCost
        ? ' Sem o custo unitário ele não entra em teste de anúncio: informe no Jarvis.'
        : ''),
    note: 'submit_product',
  };
}

async function raise(
  ctx: CommandContext,
  command: Extract<ParsedCommand, { kind: 'raise_killswitch' }>,
): Promise<CommandResult> {
  // Sobe na hora, sem pedir nada (INV-015): parar é sempre mais seguro que continuar. O banco só deixa subir.
  const change = await raiseKillswitch(ctx.tx, {
    level: command.level,
    reason: WHATSAPP_KILLSWITCH_REASON,
    actor: 'operator',
  });
  const label = killswitchLabel(change.to);
  if (!change.changed) {
    return {
      severity: 'critical',
      reply: `O kill switch já está no nível ${change.to} (${label}); nada mudou. Para baixar, use o Jarvis (passkey).`,
      note: `killswitch_unchanged:${change.to}`,
    };
  }
  return {
    severity: 'critical',
    reply:
      change.to === 3
        ? 'PARADO. Kill switch no nível 3: nada será executado até você retomar no Jarvis (passkey). Eu continuo aqui para avisar e responder.'
        : `Kill switch no nível ${change.to} (${label}). Para baixar, use o Jarvis (passkey).`,
    note: `killswitch:${change.from}->${change.to}`,
  };
}

async function resume(ctx: CommandContext): Promise<CommandResult> {
  const { level } = await getKillswitch(ctx.tx);
  return {
    reply:
      level === 0
        ? 'O kill switch já está no nível 0 (normal); não há o que retomar.'
        : `O kill switch está no nível ${level} (${killswitchLabel(level)}). Baixar é no Jarvis, com a sua passkey: pelo WhatsApp eu só consigo subir.`,
    note: `resume_info:${level}`,
  };
}

/**
 * `FALHA <cartão> <texto>` (M11; ADR-049 §1; T-1105): a queixa do dono sobre a entrega por trás do cartão, pelo MESMO serviço da rota
 * `POST /api/feedback`. O texto é do dono (instrução dele para o agente que refaz); nenhum modelo o lê aqui (G-83).
 */
async function reportFailureCommand(
  ctx: CommandContext,
  command: Extract<ParsedCommand, { kind: 'report_failure' }>,
): Promise<CommandResult> {
  const { rows } = await ctx.tx.query<{
    approval_id: string;
    action_type: string;
    payload: unknown;
  }>(
    `SELECT a.id AS approval_id, p.action_type, p.payload
       FROM approvals a JOIN proposals p ON p.id = a.proposal_id WHERE a.short_code = $1`,
    [command.code],
  );
  const row = rows[0];
  if (!row) {
    return { reply: `Não existe o cartão #${command.code}.`, note: `no_card:${command.code}` };
  }
  // O que se reporta é a entrega do agente: num cartão de imagens, a cópia que as originou (o roteiro visual).
  const target = deliveriesOfProposal(row.action_type, row.payload)[0];
  if (!target) {
    return {
      approvalId: row.approval_id,
      reply: `O cartão #${command.code} não tem entrega de agente para reportar.${row.action_type === 'agent.apply_revision' ? ' Para mudar a lição, responda 3 (Ajustar).' : ''}`,
      note: `report_no_delivery:${command.code}`,
    };
  }
  const result = await attempt(ctx.tx, () =>
    reportFailure(ctx.tx, { target, text: command.text, channel: 'whatsapp' }, ctx.redo ?? null),
  );
  if (!result.ok) {
    return {
      approvalId: row.approval_id,
      reply: result.error.message,
      note: `refused:${result.error.code}:${command.code}`,
    };
  }
  return {
    approvalId: row.approval_id,
    reply: `Anotado (#${command.code}). ${result.value.redo.detail}`,
    note: `report_failure:${command.code}`,
  };
}

/**
 * `AJUSTAR <cartão> <texto>`: no cartão de uma lição (M11; ADR-049 §3) rejeita e pede outra ao Instrutor; numa ENTREGA (M12; ADR-055 §2) segue o
 * caminho de "Reportar falha" — o agente dono refaz com a queixa do dono e, quando ele aprovar a versão nova, o Instrutor propõe a lição.
 */
async function adjustCardCommand(
  ctx: CommandContext,
  command: Extract<ParsedCommand, { kind: 'adjust_card' }>,
): Promise<CommandResult> {
  const card = await getApprovalCard(ctx.tx, command.code, ctx.engine);
  if (card === null) {
    return { reply: `Não existe o cartão #${command.code}.`, note: `no_card:${command.code}` };
  }
  if (cardOffersAdjust(card.actionType)) {
    return adjustDeliveryCommand(ctx, card, command);
  }
  if (card.summary.kind !== 'agent_revision') {
    return {
      approvalId: card.approvalId,
      reply: `O cartão #${command.code} não é de lição nem de entrega: responda 1, 2 ou 3.`,
      note: `adjust_not_lesson:${command.code}`,
    };
  }
  const revisionId = card.summary.revisionId;
  const result = await attempt(ctx.tx, () =>
    adjustRevision(
      ctx.tx,
      { engine: ctx.engine, jobs: ctx.jobs ?? null },
      { shortCode: command.code, revisionId, text: command.text, via: 'whatsapp' },
    ),
  );
  if (!result.ok) {
    return {
      approvalId: card.approvalId,
      reply: result.error.message,
      note: `refused:${result.error.code}:${command.code}`,
    };
  }
  return {
    approvalId: card.approvalId,
    reply: `Ajuste anotado (#${command.code}). O Instrutor propõe outra lição; ela chega como cartão novo.`,
    note: `adjust:${command.code}`,
  };
}

/** `AJUSTAR` numa entrega (M12; ADR-055 §2): o mesmo serviço do "Reportar falha", sobre a entrega por trás do cartão (a página, a rodada, o plano). */
async function adjustDeliveryCommand(
  ctx: CommandContext,
  card: ApprovalCard,
  command: Extract<ParsedCommand, { kind: 'adjust_card' }>,
): Promise<CommandResult> {
  const { rows } = await ctx.tx.query<{ action_type: string; payload: unknown }>(
    `SELECT p.action_type, p.payload
       FROM approvals a JOIN proposals p ON p.id = a.proposal_id WHERE a.short_code = $1`,
    [command.code],
  );
  const row = rows[0];
  const target = row ? deliveriesOfProposal(row.action_type, row.payload)[0] : undefined;
  if (!target) {
    return {
      approvalId: card.approvalId,
      reply: `O cartão #${command.code} não tem entrega de agente para ajustar.`,
      note: `adjust_no_delivery:${command.code}`,
    };
  }
  const result = await attempt(ctx.tx, () =>
    reportFailure(ctx.tx, { target, text: command.text, channel: 'whatsapp' }, ctx.redo ?? null),
  );
  if (!result.ok) {
    return {
      approvalId: card.approvalId,
      reply: result.error.message,
      note: `refused:${result.error.code}:${command.code}`,
    };
  }
  return {
    approvalId: card.approvalId,
    reply: `Ajuste anotado (#${command.code}). ${result.value.redo.detail}`,
    note: `adjust_delivery:${command.code}`,
  };
}

/** Cumpre UM comando (ou, para texto que não é comando, devolve a lista do que o Alfred entende). */
export async function runCommand(
  ctx: CommandContext,
  command: ParsedCommand | null,
): Promise<CommandResult> {
  if (command === null) {
    return { reply: `Não entendi. ${HELP_TEXT}`, note: 'unknown_text' };
  }
  switch (command.kind) {
    case 'decide_card':
      return decideCard(ctx, command);
    case 'show_card':
      return showCard(ctx, command);
    case 'status':
      return {
        reply: await buildStatusText(ctx.tx, { now: ctx.now, limits: ctx.limits }),
        note: 'status',
      };
    case 'costs':
      return {
        reply: await buildCostsText(ctx.tx, { now: ctx.now, limits: ctx.limits }),
        note: 'costs',
      };
    case 'submit_product':
      return submitProductCommand(ctx, command);
    case 'raise_killswitch':
      return raise(ctx, command);
    case 'resume':
      return resume(ctx);
    case 'report_failure':
      return reportFailureCommand(ctx, command);
    case 'adjust_card':
      return adjustCardCommand(ctx, command);
    case 'help':
      return { reply: HELP_TEXT, note: 'help' };
  }
}
