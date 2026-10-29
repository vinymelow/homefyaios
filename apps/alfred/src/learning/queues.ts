/**
 * As filas do aprendizado (M11; ADR-049; IMPLEMENTATION §8.8):
 *
 *  - `learning.instruct`: um pedido ao Instrutor (A10). Quem enfileira: o agendador (uma versão posterior da entrega reportada foi aprovada) e a
 *    API (o "Ajustar" do cartão e, no T-1108, o pedido de mudança). Quem consome: o `alfred-agents`, o único processo com a chave do modelo.
 *    SEM TENTATIVA AUTOMÁTICA (`retryLimit: 0`): uma lição gasta modelo, e repetir sozinho seria um laço de custo (INV-011).
 *  - `learning.events`: os eventos de aprovação que o vigia da lição lê (no agendador, sem modelo): relê o estado e decide se há lição a pedir.
 *  - `learning.run`: o "Rodar" de um agente criado pela tela (T-1109): a API enfileira a pergunta do dono; o `alfred-agents` roda o agente. Sem
 *    tentativa automática (gasta modelo, INV-011).
 */
import type { QueueSpec } from '@homefy/db';

export const LEARNING_QUEUES = {
  instruct: 'learning.instruct',
  events: 'learning.events',
  run: 'learning.run',
} as const;

export const LEARNING_QUEUE_SPECS: readonly QueueSpec[] = [
  { name: LEARNING_QUEUES.instruct, retryLimit: 0, expireInSeconds: 1_800 },
  { name: LEARNING_QUEUES.run, retryLimit: 0, expireInSeconds: 1_800 },
  // O vigia é idempotente (relê o estado; a tarefa do Instrutor tem chave): tentar de novo é seguro.
  {
    name: LEARNING_QUEUES.events,
    retryLimit: 5,
    retryDelaySeconds: 30,
    retryBackoff: true,
    expireInSeconds: 300,
  },
];
