/**
 * A retro semanal do A8 como a tela a lê (M7; T-713; AGENTS-MANUAL §13; G-176): a margem da semana, o que mudou contra a anterior e as três
 * frases para o dono. É uma VISTA do `InsightReport` (o contrato completo, com achados e auditoria, é do agente e mora em `agents/`): a tela
 * não precisa dele inteiro, e ele não entra no JavaScript da primeira carga (INV-023). Dinheiro em centavos inteiros (INV-010).
 */
import { z } from 'zod';
import { IsoDate, IsoDateTime, Uuid } from './primitives';

const strict = z.strictObject;

export const InsightRetroView = strict({
  id: Uuid,
  /** A chave da janela (`week-ending-AAAA-MM-DD`). */
  windowKey: z.string().min(1).max(40),
  createdAt: IsoDateTime,
  period: strict({ from: IsoDate, to: IsoDate, timezone: z.string().min(1).max(64) }),
  headline: z.string().min(1).max(600),
  margin: strict({
    revenueCents: z.number().int().safe(),
    cogsCents: z.number().int().safe(),
    shippingCents: z.number().int().safe(),
    feesCents: z.number().int().safe(),
    adSpendCents: z.number().int().safe(),
    contributionCents: z.number().int().safe(),
    /** Em pontos percentuais (23,5 = 23,5%). */
    contributionPct: z.number().finite(),
    /** Receita sobre gasto de anúncio; `null` sem gasto. */
    mer: z.number().finite().nullable(),
    vsBaseline: z.string().min(1).max(600),
  }),
  /** Exatamente três frases: o que aconteceu, por quê e o que fazer. */
  ownerNote: z.array(z.string().min(1).max(600)).length(3),
  /** O que o A8 NÃO viu (ferramenta ou dado que faltou): a tela mostra, em vez de esconder. */
  dataGaps: z.array(z.string().min(1).max(600)).max(30),
  experiments: z
    .array(
      strict({
        hypothesis: z.string().min(1).max(600),
        metric: z.string().min(1).max(200),
        durationDays: z.number().int().min(1).max(90),
      }),
    )
    .max(10),
});
export type InsightRetroView = z.infer<typeof InsightRetroView>;

/** `GET /api/insights/retro`: a retro mais recente, ou `null` enquanto nenhuma rodou. */
export const InsightRetroResponse = strict({ retro: InsightRetroView.nullable() });
export type InsightRetroResponse = z.infer<typeof InsightRetroResponse>;
