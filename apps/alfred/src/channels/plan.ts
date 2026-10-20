/**
 * Quando um cartão vai ao WhatsApp (ADR-039 ponto 6; RECONCILIATION G-78 e G-79). Função PURA: recebe o relógio e a contagem do
 * dia, e devolve a decisão; o planejador (`planner.ts`) só consulta o banco e grava. Assim o tempo é testado sem esperar nada.
 *
 *  - CRÍTICO (cartão de risco alto) sai na hora e ignora a cota e o horário silencioso;
 *  - o cartão normal só vai se a regra pediu `push: whatsapp`, e vai numa janela dos cartões (18:30 e 20:00 no fuso do dono, D-12: o
 *    briefing da manhã só informa e não é janela), dentro da cota do dia (do relógio do dono) e fora do horário silencioso;
 *  - o cartão que vence antes da próxima janela sai `expiryLeadMinutes` antes de vencer, se couber na cota e fora do silêncio;
 *  - o que não coube fica SÓ no Jarvis (e entra no briefing seguinte como linha curta). Sem resposta no prazo, a ação não acontece
 *    (INV-011): ficar só no Jarvis nunca faz nada acontecer.
 */
import {
  addDays,
  isQuietHours,
  localDate,
  localToUtc,
  nextLocalTime,
  parseHm,
  parseLocalDate,
} from '@homefy/core';
import type { ChannelLimits } from './limits';

export type JarvisOnlyReason =
  /** A regra não pediu `push: whatsapp`. */
  | 'not_requested'
  /** A cota do dia acabou em todos os momentos em que o cartão ainda faria sentido. */
  | 'quota'
  /** Todos os momentos possíveis caem no horário silencioso. */
  | 'quiet_hours'
  /** O prazo já passou (ou não sobra nenhum momento antes dele). */
  | 'too_late';

export type CardPlan =
  | { kind: 'now'; reason: 'critical' | 'window' | 'expiry_lead' }
  | { kind: 'at'; at: Date; reason: 'window' | 'expiry_lead' }
  | { kind: 'jarvis_only'; reason: JarvisOnlyReason };

export interface CardPlanInput {
  now: Date;
  /** O prazo do cartão: passado ele, a proposta expira e nada acontece. */
  expiresAt: Date;
  /** Risco alto: sai na hora, ignora cota e silêncio (G-78). */
  critical: boolean;
  /** A regra pediu `push: whatsapp` (`approval.requested.channels` inclui `whatsapp`). */
  wantsWhatsapp: boolean;
  limits: Pick<ChannelLimits, 'ownerTimeZone' | 'cardsPerDayMax' | 'quietHours' | 'cardWindows'>;
  /** Quanto antes do prazo o cartão de prazo curto sai, em minutos (`CHANNELS_EXPIRY_LEAD_MINUTES`). */
  expiryLeadMinutes: number;
  /** Cartões NORMAIS já programados ou enviados para um dia do relógio do dono (`YYYY-MM-DD`). */
  usedOnDay: (day: string) => number;
  /** Só em desenvolvimento e teste (`CHANNELS_QUIET_HOURS_OVERRIDE=off`). */
  quietHoursOff?: boolean;
}

/** Um instante a menos de 1 s do "agora" já é "agora" (o job do planejador nunca chega no mesmo milissegundo). */
const IMMEDIATE_MS = 1_000;
/** Cartão nenhum fica aberto mais que isto (o teto do prazo de uma proposta é 168 h); limita o laço de dias. */
const MAX_LOOKAHEAD_DAYS = 10;

interface Candidate {
  at: Date;
  reason: 'window' | 'expiry_lead';
}

/** Os momentos possíveis, do mais cedo ao mais tarde: as janelas dos cartões que dão tempo, e por fim "antes de vencer". */
function candidatesOf(input: CardPlanInput): Candidate[] {
  const { now, expiresAt, limits } = input;
  const tz = limits.ownerTimeZone;
  const last = new Date(expiresAt.getTime() - input.expiryLeadMinutes * 60_000);
  const candidates: Candidate[] = [];

  const today = localDate(now, tz);
  const lastDay = localDate(expiresAt, tz);
  for (let offset = 0; offset <= MAX_LOOKAHEAD_DAYS; offset += 1) {
    const day = addDays(today, offset);
    if (day > lastDay) break;
    const parts = parseLocalDate(day);
    for (const hm of limits.cardWindows) {
      const minutes = parseHm(hm);
      const at = localToUtc({ ...parts, hour: Math.floor(minutes / 60), minute: minutes % 60 }, tz);
      if (at.getTime() >= now.getTime() - IMMEDIATE_MS && at.getTime() <= last.getTime()) {
        candidates.push({ at, reason: 'window' });
      }
    }
  }
  // Antes de vencer: quando a próxima janela cairia depois do último momento útil (ou não há janela nenhuma que sirva).
  const lead = new Date(Math.max(now.getTime(), last.getTime()));
  if (lead.getTime() < expiresAt.getTime()) candidates.push({ at: lead, reason: 'expiry_lead' });
  return candidates;
}

export function planCardPush(input: CardPlanInput): CardPlan {
  if (input.critical) return { kind: 'now', reason: 'critical' };
  if (!input.wantsWhatsapp) return { kind: 'jarvis_only', reason: 'not_requested' };

  const tz = input.limits.ownerTimeZone;
  let blockedByQuota = false;
  let blockedByQuiet = false;
  for (const candidate of candidatesOf(input)) {
    if (!input.quietHoursOff && isQuietHours(candidate.at, input.limits.quietHours, tz)) {
      blockedByQuiet = true;
      continue;
    }
    if (input.usedOnDay(localDate(candidate.at, tz)) >= input.limits.cardsPerDayMax) {
      blockedByQuota = true;
      continue;
    }
    return candidate.at.getTime() - input.now.getTime() <= IMMEDIATE_MS
      ? { kind: 'now', reason: candidate.reason }
      : { kind: 'at', at: candidate.at, reason: candidate.reason };
  }
  if (blockedByQuota) return { kind: 'jarvis_only', reason: 'quota' };
  if (blockedByQuiet) return { kind: 'jarvis_only', reason: 'quiet_hours' };
  return { kind: 'jarvis_only', reason: 'too_late' };
}

/**
 * Aviso que não é cartão (resultado de ação, vencimento, normalização de saúde): fora do silêncio sai na hora; dentro dele espera o
 * fim do silêncio. Os críticos nunca passam por aqui (saem sempre na hora).
 */
export function afterQuietHours(
  now: Date,
  limits: Pick<ChannelLimits, 'ownerTimeZone' | 'quietHours'>,
  quietHoursOff = false,
): Date | null {
  if (quietHoursOff || !isQuietHours(now, limits.quietHours, limits.ownerTimeZone)) return null;
  // O próximo instante em que o relógio do dono marca o fim do silêncio.
  return nextLocalTime(limits.quietHours.to, limits.ownerTimeZone, now);
}
