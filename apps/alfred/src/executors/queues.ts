/**
 * A fila do executor (M3; ADR-036 ponto 1). Alimentada pelo despachante (`policy.decided` e `approval.decided`) e pela varredura do
 * próprio executor; consumida só pelo `alfred-executor`. O migrador a cria, com a política de tentativas abaixo. O pg-boss cuida de
 * falha de INFRAESTRUTURA (a loja fora do ar, o banco que piscou); a falha do TRABALHO (a loja recusou, a verificação não bateu)
 * é registrada na ação (`actions.error`) e não se repete sozinha.
 */
import type { QueueSpec } from '@homefy/db';
import { X3_QUEUE } from '../channels/queues';

export const EXECUTOR_QUEUES = {
  /** Uma proposta liberada (pela política ou pelo dono) à espera da escrita. */
  run: 'executor.run',
  /** Uma mensagem ao dono à espera do envio pelo WhatsApp (X3; M4, ADR-039). Alimentada pelo `alfred-api`, que grava a linha `queued`. */
  x3: X3_QUEUE,
} as const;

export const EXECUTOR_QUEUE_SPECS: readonly QueueSpec[] = [
  // O laço é idempotente (a chave `x1:<proposalId>` e o estado gravado antes de cada efeito): tentar de novo é sempre seguro.
  {
    name: EXECUTOR_QUEUES.run,
    retryLimit: 5,
    retryDelaySeconds: 15,
    retryBackoff: true,
    expireInSeconds: 600,
  },
  // O envio é pelo menos uma vez, e o estado da linha de `messages` é gravado antes do efeito: tentar de novo é seguro, e a
  // falha do envio em si (a Evolution fora do ar) é decidida pelo X3 com `attempts`, não pelo pg-boss.
  // `short`: no máximo UM job esperando por mensagem (a `singletonKey` é o id dela). Sem isso o pg-boss NÃO deduplica nada, e a
  // varredura, que roda a cada poucos segundos, empilhava um job novo para cada mensagem ainda na fila: o backlog crescia mais
  // depressa do que o worker (um job por consulta) o esvaziava, e a mensagem nova esperava atrás de duplicatas (G-100).
  {
    name: EXECUTOR_QUEUES.x3,
    policy: 'short',
    retryLimit: 3,
    retryDelaySeconds: 15,
    retryBackoff: true,
    expireInSeconds: 300,
  },
];
