/**
 * DTOs do Núcleo (`GET /api/overview`) e da auditoria do Ledger (`GET /api/ledger`), IMPLEMENTATION.md §11.2 e §13.1.
 * O Núcleo cresce a cada marco (vendas, gasto, cartões abertos…); no M0 ele mostra o que já existe: o ambiente,
 * o modo dos conectores, o kill switch e o pulso do Ledger.
 */
import { z } from 'zod';
import { IsoDateTime, Uuid } from '../primitives';
import { KillswitchStateResponse } from './killswitch';
import { StreamEvent } from './stream';

export const OverviewResponse = z.strictObject({
  generatedAt: IsoDateTime,
  environment: z.enum(['local', 'staging', 'production']),
  /** `fake` = nada toca plataformas reais (INV-013). O Jarvis deixa isso sempre visível. */
  connectorsMode: z.enum(['fake', 'record', 'real']),
  killswitch: KillswitchStateResponse,
  ledger: z.strictObject({
    /** Maior `seq` já gravado. */
    head: z.number().int().nonnegative(),
    eventsLast24h: z.number().int().nonnegative(),
  }),
  /** Os cartões esperando você (§13.1, bloco "cartões abertos, com a idade do mais antigo"). */
  approvals: z.strictObject({
    /** Propostas em `awaiting_approval`. */
    open: z.number().int().nonnegative(),
    /** Quando o cartão aberto mais antigo foi pedido (`null` sem cartões abertos). */
    oldestRequestedAt: IsoDateTime.nullable(),
    /** O prazo que vence primeiro entre os abertos (`null` sem cartões abertos). */
    nextExpiresAt: IsoDateTime.nullable(),
  }),
  /** Os canais com você (M4; G-90): o WhatsApp e a voz, com a saúde de cada um (§13.1, "saúde dos canais"). */
  channels: z.strictObject({
    whatsapp: z.strictObject({
      /** `degraded`: há um problema aberto no canal (`evolution`, `evolution-contract` ou `evolution-webhook`); `idle`: nada enviado nem recebido ainda. */
      state: z.enum(['ok', 'degraded', 'idle']),
      /** Mensagens esperando para sair (na fila ou sendo enviadas). */
      queued: z.number().int().nonnegative(),
      /** Envios que falharam de vez nas últimas 24 h. */
      failedLast24h: z.number().int().nonnegative(),
      lastSentAt: IsoDateTime.nullable(),
      lastReceivedAt: IsoDateTime.nullable(),
      /** Os componentes do canal em alerta agora. */
      degraded: z.array(z.string()),
      /** Os cartões normais já programados ou enviados para HOJE (relógio do dono), contra a cota diária (G-79). */
      cardsToday: z.number().int().nonnegative(),
      cardsPerDayMax: z.number().int().positive(),
      /** O horário silencioso vale agora: o Alfred só avisa o que é crítico até o fim dele. */
      quietNow: z.boolean(),
    }),
    voice: z.strictObject({
      /** `off`: sem a chave da Ultravox neste ambiente; `needs_cap`: falta o teto diário de minutos; `cap_reached`: o dia acabou. */
      state: z.enum(['off', 'needs_cap', 'ready', 'cap_reached']),
      /** `fake`: a Ultravox falsa (nada de áudio de verdade); `null` com a voz desligada. */
      mode: z.enum(['real', 'fake']).nullable(),
      /** O teto diário definido pelo dono, em minutos; `null` se ainda não definiu. */
      capMinutes: z.number().int().nonnegative().nullable(),
      /** O gasto do dia (relógio do dono): as chamadas abertas contam pelo prazo inteiro. */
      usedSeconds: z.number().int().nonnegative(),
      /** O que sobra do dia; `null` sem teto. */
      remainingSeconds: z.number().int().nullable(),
      /** A chamada ainda aberta (a mais recente), para o Jarvis encerrar a que a aba anterior deixou. */
      openCall: z.strictObject({ callId: Uuid, expiresAt: IsoDateTime }).nullable(),
      /** `voice.idle_close_seconds` (`knowledge/ops/channels.yaml`; ADR-054 ponto 3): a chamada aberta pela palavra fecha após este silêncio. */
      idleCloseSeconds: z.number().int().min(5).max(600),
      /** `voice.wake_word_enabled` do arquivo: o padrão de um computador NOVO; a escolha de cada aparelho fica no navegador dele. */
      wakeWordDefault: z.boolean(),
    }),
  }),
});
export type OverviewResponse = z.infer<typeof OverviewResponse>;

export const LEDGER_DEFAULT_LIMIT = 20;
export const LEDGER_MAX_LIMIT = 100;

/** Paginação por cursor, nunca por número de página (§11.1). Do mais novo para o mais antigo. */
export const LedgerPage = z.strictObject({
  items: z.array(StreamEvent),
  /** Passe em `?cursor=` para a página seguinte; `null` quando acabou. */
  nextCursor: z.string().nullable(),
});
export type LedgerPage = z.infer<typeof LedgerPage>;
