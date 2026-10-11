/**
 * As filas do Product Engine (M2; ADR-033, ADR-034). As filas são criadas pelo migrador (`alfred migrate`), que fixa a política
 * de tentativas de cada uma. O pg-boss só cuida de falha de INFRAESTRUTURA (banco fora, processo que caiu): falha do
 * trabalho em si (o agente devolveu lixo, a rede do modelo caiu) é registrada em `agent_tasks` e decidida pelo orquestrador,
 * com as regras da §7.4.
 */
import type { QueueSpec } from '@homefy/db';

export const ORCHESTRATOR_QUEUES = {
  /** Eventos que andam uma execução (envio do produto, fim de tarefa, decisão de política, aprovação). Alimentada pelo despachante. */
  events: 'orchestrator.events',
  /** Uma tarefa de agente. Alimentada pelo orquestrador (`advance`), consumida pelo `alfred-agents`. */
  agents: 'agents.run',
  /** Uma proposta à espera da política. Alimentada pelo despachante (`proposal.created`), consumida pela `alfred-api` (E3). */
  policy: 'policy.evaluate',
} as const;

export const ORCHESTRATOR_QUEUE_SPECS: readonly QueueSpec[] = [
  // Os handlers são idempotentes (reler o estado e decidir de novo dá o mesmo resultado): tentar de novo é sempre seguro.
  {
    name: ORCHESTRATOR_QUEUES.events,
    retryLimit: 5,
    retryDelaySeconds: 30,
    retryBackoff: true,
    expireInSeconds: 300,
  },
  // Uma tarefa pode levar até 10 min (§7.4); o job expira só depois, com folga, e tenta de novo no máximo 2 vezes.
  {
    name: ORCHESTRATOR_QUEUES.agents,
    retryLimit: 2,
    retryDelaySeconds: 60,
    retryBackoff: true,
    expireInSeconds: 1_200,
  },
  {
    name: ORCHESTRATOR_QUEUES.policy,
    retryLimit: 5,
    retryDelaySeconds: 10,
    retryBackoff: true,
    expireInSeconds: 120,
  },
];
