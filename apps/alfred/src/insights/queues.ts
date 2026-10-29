/**
 * As filas da retro semanal (M7; T-712; G-176, G-177). `insights.weekly`: o agendador a enfileira no domingo e ele mesmo a consome, porque é ele quem
 * lê `limits`, o Ledger e as métricas e calcula a semana. `insights.retro`: o agendador entrega a semana calculada e o processo dos agentes roda o A8
 * (a chave do modelo só existe lá). SEM TENTATIVA AUTOMÁTICA: a retro gasta modelo, e repetir sozinha seria um laço de custo (INV-011); a janela
 * não duplica (`short` + `singletonKey` na janela, e `insight_reports` é única por tipo e janela).
 */
import type { QueueSpec } from '@homefy/db';
import { z } from 'zod';

export const INSIGHT_QUEUES = { weekly: 'insights.weekly', retro: 'insights.retro' } as const;

export const INSIGHT_QUEUE_SPECS: readonly QueueSpec[] = [
  { name: INSIGHT_QUEUES.weekly, policy: 'short', retryLimit: 0, expireInSeconds: 1_800 },
  { name: INSIGHT_QUEUES.retro, policy: 'short', retryLimit: 0, expireInSeconds: 3_600 },
];

/** A ocorrência semanal: o instante em que venceu decide QUAL semana é (uma ocorrência atrasada explica a semana dela, não a de hoje). */
export const InsightWeeklyJob = z.strictObject({
  dueAt: z.iso.datetime(),
});
export type InsightWeeklyJob = z.infer<typeof InsightWeeklyJob>;

const WeekOk = z.strictObject({
  status: z.literal('ok'),
  orders: z.number().int().min(0).safe(),
  units: z.number().int().min(0).safe(),
  revenueCents: z.number().int().safe(),
  refundsCents: z.number().int().min(0).safe(),
  cogsCents: z.number().int().min(0).safe(),
  shippingCents: z.number().int().min(0).safe(),
  feesCents: z.number().int().min(0).safe(),
  adSpendCents: z.number().int().min(0).safe(),
  contributionCents: z.number().int().safe(),
  contributionBps: z.number().int().safe(),
  merMilli: z.number().int().min(0).safe().nullable(),
  openAdDays: z.number().int().min(0).safe(),
});

/** A semana calculada que viaja do agendador ao processo dos agentes (mesma forma de `InsightRound`). */
export const InsightRetroJob = z.strictObject({
  correlationId: z.uuid(),
  round: z.strictObject({
    windowKey: z.string().min(1).max(40),
    from: z.iso.date(),
    to: z.iso.date(),
    periodFromUtc: z.iso.datetime(),
    periodToUtc: z.iso.datetime(),
    timezone: z.string().min(1).max(64),
    current: WeekOk,
    baseline: WeekOk.nullable(),
    /** "Certo de primeira" (M12; ADR-055 §3): quem passou da meta de "Ajustar" nesta semana e quantas lições foram aplicadas desde o começo dela. */
    quality: z.strictObject({
      targetAdjustRounds: z.number().min(0).max(20),
      agentsAboveTarget: z
        .array(
          z.strictObject({
            agent: z.string().regex(/^(A([0-9]|10)|U(0[1-9]|[1-9][0-9]))$/),
            department: z.string().min(1).max(40),
            adjustments: z.number().int().min(1).safe(),
            /** A média de "Ajustar" por entrega ajustada do agente, em milésimos (1500 = 1,5). */
            avgAdjustRoundsMilli: z.number().int().min(0).safe(),
          }),
        )
        .max(20),
      lessonsAppliedSince: z.number().int().min(0).safe(),
    }),
  }),
});
export type InsightRetroJob = z.infer<typeof InsightRetroJob>;
