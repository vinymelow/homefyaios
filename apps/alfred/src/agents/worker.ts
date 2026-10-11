/**
 * O worker da fila `agents.run` (alfred-agents; INV-014): nasce de `defineWorker`, então com o kill switch no nível 3 nenhuma
 * tarefa de agente começa (o job fica adiado, não perdido). Roda UMA tarefa por vez neste processo; mais paralelismo são mais
 * réplicas do `alfred-agents` (o limite do plano é 3 tarefas simultâneas, §7.4).
 *
 * O job é um contrato entre dois processos: o orquestrador o valida ao criar, e este o valida ao receber. Job malformado nunca
 * vai funcionar, então é registrado e descartado em vez de repetido; falha de infraestrutura (banco fora) sobe como erro, e o
 * pg-boss tenta de novo. A falha do TRABALHO (saída inválida, orçamento, erro do modelo) não chega aqui: o runtime a grava
 * como tarefa terminada e o orquestrador decide (§7.4).
 */
import { AgentJob } from '@homefy/contracts/agents';
import type { Pool } from '@homefy/db';
import { noopLogger, type Logger } from '../lib/logger';
import type { JobQueue } from '../lib/queue';
import { defineWorker } from '../lib/worker';
import { ORCHESTRATOR_QUEUES } from '../orchestrator/queues';
import type { AgentRuntime } from './runtime';

export interface AgentWorkerOptions {
  jobs: JobQueue;
  /** O pool do `agents_rw`: lê o kill switch. */
  db: Pool;
  runtime: AgentRuntime;
  logger?: Logger;
  /** De quanto em quanto tempo olhar a fila quando está vazia, em segundos. Os testes encurtam. */
  pollingIntervalSeconds?: number;
  /** Quanto adiar um job que chegou com o kill switch ativo, em segundos (padrão do `defineWorker`: 15). */
  deferSeconds?: number;
}

export async function registerAgentWorker(options: AgentWorkerOptions): Promise<void> {
  const log = options.logger ?? noopLogger;
  await defineWorker<object>({
    name: 'agents',
    queue: ORCHESTRATOR_QUEUES.agents,
    jobs: options.jobs,
    db: options.db,
    logger: log,
    ...(options.pollingIntervalSeconds === undefined
      ? {}
      : { pollingIntervalSeconds: options.pollingIntervalSeconds }),
    ...(options.deferSeconds === undefined ? {} : { deferSeconds: options.deferSeconds }),
    handler: async (queued) => {
      const parsed = AgentJob.safeParse(queued.data);
      if (!parsed.success) {
        log.error(
          { jobId: queued.id, problems: parsed.error.issues.map((i) => i.message).slice(0, 5) },
          'job de agente malformado descartado (nunca vai funcionar)',
        );
        return;
      }
      const result = await options.runtime.run(parsed.data);
      log.info({ jobId: queued.id, agent: parsed.data.agent, result }, 'job de agente concluído');
    },
  });
}
