/**
 * A fila do executor (M3; ADR-036 ponto 1). Alimentada pelo despachante (`policy.decided` e `approval.decided`) e pela varredura do
 * próprio executor; consumida só pelo `alfred-executor`. O migrador a cria, com a política de tentativas abaixo. O pg-boss cuida de
 * falha de INFRAESTRUTURA (a loja fora do ar, o banco que piscou); a falha do TRABALHO (a loja recusou, a verificação não bateu)
 * é registrada na ação (`actions.error`) e não se repete sozinha.
 */
import type { QueueSpec } from '@homefy/db';

export const EXECUTOR_QUEUES = {
  /** Uma proposta liberada (pela política ou pelo dono) à espera da escrita. */
  run: 'executor.run',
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
];
