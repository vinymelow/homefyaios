/**
 * O bloco `channels` do Núcleo (`GET /api/overview`; G-90; IMPLEMENTATION.md §13.1, "saúde dos canais"): como estão o WhatsApp e a
 * voz, lidos do banco (mensagens, Ledger, `limits` e `voice_calls`). Só leitura. A saúde do WhatsApp vem dos mesmos avisos que o
 * `ChannelHealthSweeper` e a rota do webhook gravam (`health.degraded` e `health.recovered`): o Núcleo não inventa um segundo critério.
 */
import type { OverviewResponse } from '@homefy/contracts';
import type { Queryable } from '@homefy/db';
import { isQuietHours, localDate } from '@homefy/core';
import type { VoiceConfig } from '../config';
import { readLimit } from '../lib/limits';
import type { ChannelLimits } from './limits';
import { cardsPerDay } from './quota';
import { usedVoiceSeconds } from './voice/session';

/** Os componentes do canal do WhatsApp (ADR-039): o envio, o contrato do envio e o contrato do webhook. */
export const WHATSAPP_COMPONENTS = [
  'evolution',
  'evolution-contract',
  'evolution-webhook',
] as const;

/** Abaixo disto o dia não comporta mais uma chamada (o mesmo mínimo da criação da sessão). */
const MIN_CALL_SECONDS = 30;

export interface ChannelsOverviewOptions {
  voice: Pick<VoiceConfig, 'mode'>;
  limits: Pick<
    ChannelLimits,
    | 'ownerTimeZone'
    | 'cardsPerDayMax'
    | 'quietHours'
    | 'voiceIdleCloseSeconds'
    | 'voiceWakeWordDefault'
  >;
  /** `CHANNELS_QUIET_HOURS_OVERRIDE=off` (só em desenvolvimento e teste). */
  quietHoursOff?: boolean;
  now: Date;
}

export async function readChannelsOverview(
  db: Queryable,
  options: ChannelsOverviewOptions,
): Promise<OverviewResponse['channels']> {
  // Em sequência: quem chama pode estar dentro de uma transação, que é uma conexão só.
  const health = await db.query<{ component: string; type: string }>(
    `SELECT DISTINCT ON (payload ->> 'component') payload ->> 'component' AS component, type
       FROM events
      WHERE type IN ('health.degraded', 'health.recovered') AND payload ->> 'component' = ANY($1)
      ORDER BY payload ->> 'component', seq DESC`,
    [[...WHATSAPP_COMPONENTS]],
  );
  const degraded = health.rows.filter((r) => r.type === 'health.degraded').map((r) => r.component);

  const messages = await db.query<{
    queued: number;
    failed: number;
    last_sent: Date | null;
    last_received: Date | null;
  }>(
    `SELECT count(*) FILTER (WHERE direction = 'out' AND status IN ('queued', 'sending'))::int AS queued,
            count(*) FILTER (WHERE direction = 'out' AND status = 'failed'
                               AND created_at > now() - interval '24 hours')::int AS failed,
            max(sent_at) FILTER (WHERE direction = 'out' AND status = 'sent') AS last_sent,
            max(created_at) FILTER (WHERE direction = 'in' AND status IN ('received', 'handled')) AS last_received
       FROM messages`,
  );
  const m = messages.rows[0];
  const lastSentAt = m?.last_sent ?? null;
  const lastReceivedAt = m?.last_received ?? null;
  const tz = options.limits.ownerTimeZone;
  const cards = await cardsPerDay(db, tz);

  const whatsapp: OverviewResponse['channels']['whatsapp'] = {
    state:
      degraded.length > 0
        ? 'degraded'
        : lastSentAt === null && lastReceivedAt === null
          ? 'idle'
          : 'ok',
    queued: m?.queued ?? 0,
    failedLast24h: m?.failed ?? 0,
    lastSentAt: lastSentAt?.toISOString() ?? null,
    lastReceivedAt: lastReceivedAt?.toISOString() ?? null,
    degraded,
    cardsToday: cards.get(localDate(options.now, tz)) ?? 0,
    cardsPerDayMax: options.limits.cardsPerDayMax,
    quietNow:
      options.quietHoursOff !== true && isQuietHours(options.now, options.limits.quietHours, tz),
  };

  return { whatsapp, voice: await readVoiceOverview(db, options) };
}

async function readVoiceOverview(
  db: Queryable,
  options: ChannelsOverviewOptions,
): Promise<OverviewResponse['channels']['voice']> {
  const capMinutes = await readLimit(db, 'voice.daily_minutes_cap');
  const usedSeconds = await usedVoiceSeconds(db, options.limits.ownerTimeZone, options.now);
  const open = await db.query<{ id: string; expires_at: Date }>(
    `SELECT id, expires_at FROM voice_calls
      WHERE ended_at IS NULL AND expires_at > now() ORDER BY created_at DESC LIMIT 1`,
  );
  const remainingSeconds = capMinutes === null ? null : Math.floor(capMinutes * 60) - usedSeconds;
  const row = open.rows[0];

  const state: OverviewResponse['channels']['voice']['state'] =
    options.voice.mode === 'off'
      ? 'off'
      : capMinutes === null
        ? 'needs_cap'
        : (remainingSeconds as number) < MIN_CALL_SECONDS
          ? 'cap_reached'
          : 'ready';
  return {
    state,
    mode: options.voice.mode === 'off' ? null : options.voice.mode,
    capMinutes: capMinutes === null ? null : Math.floor(capMinutes),
    usedSeconds,
    remainingSeconds,
    openCall:
      row === undefined ? null : { callId: row.id, expiresAt: row.expires_at.toISOString() },
    // M12 (ADR-054 ponto 3): o navegador lê os parâmetros daqui; nada fica fixo nele.
    idleCloseSeconds: options.limits.voiceIdleCloseSeconds,
    wakeWordDefault: options.limits.voiceWakeWordDefault,
  };
}
