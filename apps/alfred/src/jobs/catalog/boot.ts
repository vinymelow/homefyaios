/**
 * A primeira carga do catálogo. Quando o scheduler sobe e o espelho nunca foi sincronizado, enfileira UMA sincronização
 * completa. Depois da primeira, quem mantém o espelho em dia são os webhooks e a reconciliação noturna; reiniciar o
 * processo não dispara carga nova.
 */
import type { Pool } from '@homefy/db';
import { noopLogger, type Logger } from '../../lib/logger';
import type { JobQueue } from '../../lib/queue';
import { CATALOG_QUEUES } from './queues';

/** @returns `true` se uma carga inicial foi enfileirada agora (e `false` se o espelho já foi sincronizado ou ela já espera na fila). */
export async function ensureInitialSync(
  pool: Pool,
  jobs: JobQueue,
  logger: Logger = noopLogger,
): Promise<boolean> {
  const { rows } = await pool.query(
    `SELECT 1 FROM catalog_syncs WHERE status IN ('running', 'succeeded') LIMIT 1`,
  );
  if (rows.length > 0) return false;
  // A fila `catalog.sync` é `short`: dois boots seguidos (ou duas instâncias) não enfileiram duas cargas iniciais.
  const id = await jobs.send(CATALOG_QUEUES.sync, { kind: 'full', trigger: 'boot' });
  if (id === null) return false; // já há uma sincronização esperando na fila
  logger.info({ jobId: id }, 'catálogo nunca sincronizado: carga inicial enfileirada');
  return true;
}
