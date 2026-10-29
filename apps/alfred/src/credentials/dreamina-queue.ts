/**
 * A fila da Dreamina pelo Jarvis (M11, T-1111; ADR-050 ponto 3): o `alfred-api` grava o pedido do dono (`dreamina_requests`) e enfileira aqui;
 * o `alfred-executor`, o único com a CLI e a sessão (INV-001), consome. É o mesmo caminho API → executor do "testar conexão" do cofre (T-707):
 * a API nunca toca a sessão. SEM TENTATIVA AUTOMÁTICA (INV-011): um login que falha termina `failed` e o dono pede de novo; o prazo do job cobre
 * a espera do dono no site (o código vale ~10 min).
 */
import type { QueueSpec } from '@homefy/db';
import { DreaminaAction } from '@homefy/contracts/dreamina';
import { z } from 'zod';

export const DREAMINA_QUEUE = 'dreamina.session';

export const DREAMINA_QUEUE_SPECS: readonly QueueSpec[] = [
  { name: DREAMINA_QUEUE, policy: 'standard', retryLimit: 0, expireInSeconds: 1_200 },
];

/** O job: só o id do pedido e a ação. O resto o executor lê do banco (a fonte da verdade é a linha). */
export const DreaminaJob = z.strictObject({ requestId: z.uuid(), action: DreaminaAction });
export type DreaminaJob = z.infer<typeof DreaminaJob>;

/** Quanto um pedido espera na fila antes de a tela o dar por vencido (o executor desligado, a Dreamina fora do `VIDEO_PROVIDER`). */
export const DREAMINA_PICKUP_SECONDS = 120;
