/**
 * As filas dos canais com o dono (M4; ADR-039). As três `channels.*` são consumidas pelo `alfred-api`; `executor.x3` (o enviador),
 * pelo `alfred-executor` (`executors/queues.ts`). O migrador as cria, com a política de tentativas abaixo. O pg-boss cuida de falha
 * de INFRAESTRUTURA; falha do TRABALHO (a Evolution recusou o envio) fica na própria linha de `messages` (`attempts`, `last_error`).
 *
 * Estas filas, com `executor.x3`, formam a lista fechada que o kill switch no nível 3 NÃO congela (G-82).
 */
import type { QueueSpec } from '@homefy/db';

/**
 * A fila do enviador (X3): alimentada pelo `alfred-api` (que grava a linha `queued`), consumida SÓ pelo `alfred-executor`. O nome
 * mora aqui, e não em `executors/`, porque `channels/**` lê conteúdo não confiável e nunca importa o executor (INV-001);
 * `executors/queues.ts` usa este mesmo nome.
 */
export const X3_QUEUE = 'executor.x3';

export const CHANNEL_QUEUES = {
  /** Uma mensagem do dono à espera do cumprimento (`message.received`, alimentada pelo despachante). */
  inbound: 'channels.inbound',
  /** Um evento que talvez mereça aviso ao dono (cartão, kill switch, saúde...). Alimentada pelo despachante. */
  outbound: 'channels.outbound',
  /** A hora do briefing da manhã ou da noite. Alimentada pelo `DailyScheduler` do `alfred-scheduler`. */
  briefing: 'channels.briefing',
} as const;

export const CHANNEL_QUEUE_SPECS: readonly QueueSpec[] = [
  // Os três handlers são idempotentes (a linha de `messages` e a `dedupe_key` guardam o que já foi feito): repetir é seguro.
  {
    name: CHANNEL_QUEUES.inbound,
    retryLimit: 5,
    retryDelaySeconds: 5,
    retryBackoff: true,
    expireInSeconds: 120,
  },
  {
    name: CHANNEL_QUEUES.outbound,
    retryLimit: 5,
    retryDelaySeconds: 10,
    retryBackoff: true,
    expireInSeconds: 120,
  },
  {
    name: CHANNEL_QUEUES.briefing,
    retryLimit: 3,
    retryDelaySeconds: 60,
    retryBackoff: true,
    expireInSeconds: 300,
  },
];
