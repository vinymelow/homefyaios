/**
 * As filas dos criativos (M5; ADR-041, IMPLEMENTATION.md §5.10). O migrador as cria, com a política de tentativas abaixo. O pg-boss
 * só cuida de falha de INFRAESTRUTURA; a falha do TRABALHO (o provedor recusou, o arquivo não é MP4) fica no próprio criativo
 * (`status`, `failure_code`) e não se repete sozinha.
 *
 * Ambas têm política `short` (no máximo UM job esperando por `singletonKey`, que é o id do criativo): sem ela o pg-boss não
 * deduplica, e uma varredura que roda a cada poucos segundos empilharia um job novo por criativo ainda parado (G-100).
 */
import type { QueueSpec } from '@homefy/db';

export const CREATIVE_QUEUES = {
  /** Um vídeo que acabou de ficar pronto, foi checado, foi auditado ou foi revisado: o motor lê o estado e dá o próximo passo. Consumida pelo `alfred-scheduler`. */
  advance: 'creatives.advance',
  /** A auditoria de UM vídeo (o A5 em modo criativo, sem passo de playbook). Alimentada pelo motor, consumida pelo `alfred-agents`. */
  audit: 'agents.audit',
} as const;

export const CREATIVE_QUEUE_SPECS: readonly QueueSpec[] = [
  // O motor relê o estado e decide de novo: repetir é sempre seguro.
  {
    name: CREATIVE_QUEUES.advance,
    policy: 'short',
    retryLimit: 5,
    retryDelaySeconds: 10,
    retryBackoff: true,
    expireInSeconds: 300,
  },
  // Como `agents.run`: uma tarefa de agente pode levar minutos, e o job expira só depois, com folga.
  {
    name: CREATIVE_QUEUES.audit,
    policy: 'short',
    retryLimit: 2,
    retryDelaySeconds: 60,
    retryBackoff: true,
    expireInSeconds: 1_200,
  },
];
