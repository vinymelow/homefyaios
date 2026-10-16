/**
 * Esquema da fila (pg-boss, ADR-005/ADR-031), instalado no MESMO Postgres.
 * Roda como administrador, junto com as migrações: o `createQueue` do pg-boss cria uma partição (DDL), e
 * nenhum papel de aplicação tem esse poder. Os processos só usam as filas que já existem.
 */
import { PgBoss } from 'pg-boss';
import type { Pool } from './client';

export const QUEUE_SCHEMA = 'pgboss';

/** Uma fila com a política de tentativas dos seus jobs (o que um job que falha faz: tenta de novo, quando, quantas vezes). */
export interface QueueSpec {
  name: string;
  /**
   * Quantos jobs a fila aceita ao mesmo tempo. `standard` (padrão): quantos chegarem, e a `singletonKey` NÃO deduplica nada.
   * `short`: no máximo UM job esperando por `singletonKey` (sem chave, um só para a fila inteira; um pedido novo, enquanto
   * outro da mesma chave espera, é recusado: serve a "sincronize" repetido e à varredura que reenfileira). `singleton`,
   * `stately` e `exclusive` limitam também os ativos. NÃO muda depois que a fila existe: trocar exige recriá-la.
   */
  policy?: 'standard' | 'short' | 'singleton' | 'stately' | 'exclusive';
  /** Quantas vezes um job que falhou é tentado de novo antes de ser dado como falho. Padrão do pg-boss: 2. */
  retryLimit?: number;
  /** Espera entre tentativas, em segundos (a base, quando há `retryBackoff`). Padrão: 0. */
  retryDelaySeconds?: number;
  /** Espera exponencial: `retryDelaySeconds` dobra a cada tentativa. */
  retryBackoff?: boolean;
  /** Teto da espera exponencial, em segundos. */
  retryDelayMaxSeconds?: number;
  /** Quanto um job pode ficar em execução antes de ser dado como falho e tentado de novo. Padrão: 900. */
  expireInSeconds?: number;
}

export interface QueueSchemaOptions {
  /** Filas a garantir (idempotente), só pelo nome ou com a política de tentativas. Vêm das assinaturas e dos workers. */
  queues?: readonly (string | QueueSpec)[];
}

/** Os nomes das opções do pg-boss; só o que foi informado vai (o resto fica no padrão dele). */
function queueOptions(spec: QueueSpec) {
  return {
    ...(spec.retryLimit === undefined ? {} : { retryLimit: spec.retryLimit }),
    ...(spec.retryDelaySeconds === undefined ? {} : { retryDelay: spec.retryDelaySeconds }),
    ...(spec.retryBackoff === undefined ? {} : { retryBackoff: spec.retryBackoff }),
    ...(spec.retryDelayMaxSeconds === undefined
      ? {}
      : { retryDelayMax: spec.retryDelayMaxSeconds }),
    ...(spec.expireInSeconds === undefined ? {} : { expireInSeconds: spec.expireInSeconds }),
  };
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
    for (const entry of options.queues ?? []) {
      const spec: QueueSpec = typeof entry === 'string' ? { name: entry } : entry;
      const queueOpts = queueOptions(spec);
      await boss.createQueue(spec.name, {
        ...queueOpts,
        ...(spec.policy === undefined ? {} : { policy: spec.policy }),
      });
      // Criar não muda uma fila que já existe: reaplicar a política garante que o código e o banco concordam.
      if (Object.keys(queueOpts).length > 0) await boss.updateQueue(spec.name, queueOpts);
    }
  } finally {
    await boss.stop({ close: false, graceful: true });
  }
  if (failure) throw failure;
}
