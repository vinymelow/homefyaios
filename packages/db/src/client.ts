import pg from 'pg';

export type Pool = pg.Pool;
export type PoolClient = pg.PoolClient;
/** Qualquer coisa que execute `query`: um pool ou uma conexão dentro de uma transação. */
export type Queryable = pg.Pool | pg.PoolClient;

const BIGINT_OID = 20;
let parsersInstalled = false;

/**
 * BIGINT chega do driver como string. O domínio usa inteiros seguros (ADR-030), então convertemos e
 * falhamos alto se um valor passar de 2^53, em vez de arredondar dinheiro em silêncio.
 */
export function installTypeParsers(): void {
  if (parsersInstalled) return;
  pg.types.setTypeParser(BIGINT_OID, (value) => {
    const n = Number(value);
    if (!Number.isSafeInteger(n)) throw new RangeError(`bigint fora do intervalo seguro: ${value}`);
    return n;
  });
  parsersInstalled = true;
}

export interface PoolOptions {
  max?: number;
  /** Aparece em pg_stat_activity: ajuda a ver qual processo prende uma conexão. */
  applicationName?: string;
}

export function createPool(connectionString: string, options: PoolOptions = {}): Pool {
  installTypeParsers();
  const pool = new pg.Pool({
    connectionString,
    max: options.max ?? 10,
    application_name: options.applicationName,
    idleTimeoutMillis: 30_000,
  });
  // Uma conexão ociosa que cai não pode derrubar o processo; o pool abre outra sob demanda.
  pool.on('error', () => undefined);
  return pool;
}

/** Executa `fn` numa transação: COMMIT se resolver, ROLLBACK se lançar. */
export async function withTransaction<T>(
  pool: Pool,
  fn: (client: PoolClient) => Promise<T>,
): Promise<T> {
  const client = await pool.connect();
  try {
    await client.query('BEGIN');
    const result = await fn(client);
    await client.query('COMMIT');
    return result;
  } catch (e) {
    await client.query('ROLLBACK').catch(() => undefined);
    throw e;
  } finally {
    client.release();
  }
}
