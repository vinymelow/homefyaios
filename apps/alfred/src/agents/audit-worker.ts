/**
 * O worker da fila `agents.audit` (alfred-agents; INV-014; M5-g, ADR-041 ponto 8): a auditoria de UM vídeo gerado, feita pelo A5 sem
 * passo de playbook. Nasce de `defineWorker`, então com o kill switch no nível 3 nenhuma auditoria começa (o job fica adiado, não
 * perdido). Roda UMA por vez neste processo, como o worker de `agents.run`.
 *
 * O job é um contrato entre dois processos: o motor de criativos o valida ao criar e este o valida ao receber. Job malformado nunca
 * vai funcionar, então é registrado e descartado em vez de repetido; falha de infraestrutura sobe como erro e o pg-boss tenta de novo.
 * A falha do TRABALHO (saída inválida, orçamento, erro do modelo) não chega aqui: o runtime a grava como tarefa terminada e o motor de
 * criativos decide se pede outra tentativa.
 */
import { CreativeAuditJob } from '@homefy/contracts/agents';
import type { Pool } from '@homefy/db';
import { CREATIVE_QUEUES } from '../creatives/queues';
import { noopLogger, type Logger } from '../lib/logger';
import type { JobQueue } from '../lib/queue';
import { defineWorker } from '../lib/worker';
import type { AgentRuntime } from './runtime';

export interface CreativeAuditWorkerOptions {
  jobs: JobQueue;
  /** O pool do `agents_rw`: lê o kill switch. */
  db: Pool;
  runtime: AgentRuntime;
  logger?: Logger;
  /** De quanto em quanto tempo olhar a fila quando está vazia, em segundos. Os testes encurtam. */
  pollingIntervalSeconds?: number;
  /** Quanto adiar um job que chegou com o kill switch ativo, em segundos. */
  deferSeconds?: number;
}

export async function registerCreativeAuditWorker(
  options: CreativeAuditWorkerOptions,
): Promise<void> {
  const log = options.logger ?? noopLogger;
  await defineWorker<object>({
    name: 'creative-audit',
    queue: CREATIVE_QUEUES.audit,
    jobs: options.jobs,
    db: options.db,
    logger: log,
    ...(options.pollingIntervalSeconds === undefined
      ? {}
      : { pollingIntervalSeconds: options.pollingIntervalSeconds }),
    ...(options.deferSeconds === undefined ? {} : { deferSeconds: options.deferSeconds }),
    handler: async (queued) => {
      const parsed = CreativeAuditJob.safeParse(queued.data);
      if (!parsed.success) {
        log.error(
          { jobId: queued.id, problems: parsed.error.issues.map((i) => i.message).slice(0, 5) },
          'job de auditoria de vídeo malformado descartado (nunca vai funcionar)',
        );
        return;
      }
      const result = await options.runtime.auditCreative(parsed.data);
      log.info(
        { jobId: queued.id, creativeId: parsed.data.creativeId, result },
        'auditoria de vídeo concluída',
      );
    },
  });
}
