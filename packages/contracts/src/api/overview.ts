/**
 * DTOs do Núcleo (`GET /api/overview`) e da auditoria do Ledger (`GET /api/ledger`), IMPLEMENTATION.md §11.2 e §13.1.
 * O Núcleo cresce a cada marco (vendas, gasto, cartões abertos…); no M0 ele mostra o que já existe: o ambiente,
 * o modo dos conectores, o kill switch e o pulso do Ledger.
 */
import { z } from 'zod';
import { IsoDateTime } from '../primitives';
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
