/**
 * Esquema da fila (pg-boss, ADR-005/ADR-031), instalado no MESMO Postgres.
 * Roda como administrador, junto com as migrações: o `createQueue` do pg-boss cria uma partição (DDL), e
 * nenhum papel de aplicação tem esse poder. Os processos só usam as filas que já existem.
 */
import { PgBoss } from 'pg-boss';
import type { Pool } from './client';

export const QUEUE_SCHEMA = 'pgboss';

export interface QueueSchemaOptions {
  /** Filas a garantir (idempotente). Vêm das assinaturas e dos workers da Alfred. */
  queues?: readonly string[];
}

export async function installQueueSchema(
  pool: Pool,
  options: QueueSchemaOptions = {},
): Promise<void> {
  const boss = new PgBoss({
    // Reaproveita a conexão do administrador: o pg-boss não abre pool próprio nem fecha o nosso.
    db: {
      // Resultado do `pg` como está: consultas com várias instruções voltam como lista, e o pg-boss conta com isso.
      executeSql: async (text, values) =>
        (await pool.query(text, values as unknown[] | undefined)) as unknown as { rows: unknown[] },
    },
    schema: QUEUE_SCHEMA,
    migrate: true,
    createSchema: true,
    supervise: false, // quem supervisiona é o alfred-scheduler, em execução normal
    schedule: false,
  });
  let failure: unknown;
  boss.on('error', (e: unknown) => {
    failure = e;
  });
  await boss.start();
  try {
    for (const queue of options.queues ?? []) await boss.createQueue(queue);
  } finally {
    await boss.stop({ close: false, graceful: true });
  }
  if (failure) throw failure;
}
