/**
 * Ponto de entrada do processo `alfred-api` (rotas HTTP, SSE, autenticação; IMPLEMENTATION.md §4.1).
 *
 * Falha rápida e alto: configuração inválida, banco inacessível ou conexão com o papel errado derrubam o processo
 * antes de ele aceitar a primeira requisição. Um processo que sobe "meio configurado" é pior do que um que não sobe.
 */
import { createPool } from '@homefy/db';
import { ConfigError, describeConfig, loadApiConfig } from './config';
import { buildServer } from './http/server';
import { createLogger } from './lib/log';
import { createScrubber } from './lib/redact';

const SHUTDOWN_GRACE_MS = 15_000;

async function main(): Promise<void> {
  const config = loadApiConfig(); // lança ConfigError com TODOS os problemas

  const logger = createLogger({
    level: config.logLevel,
    service: 'api',
    secrets: [config.sessionSecret, ...secretsOf(config.databaseUrl)],
  });
  const pool = createPool(config.databaseUrl, { applicationName: 'alfred-api' });

  const { rows } = await pool.query<{ role: string }>('SELECT session_user::text AS role');
  if (rows[0]?.role !== 'api_rw') {
    throw new Error(
      `o alfred-api precisa conectar como "api_rw" (privilégio mínimo), mas conectou como "${rows[0]?.role ?? '?'}"`,
    );
  }

  const app = await buildServer({ config, pool, logger });
  await app.listen({ host: config.host, port: config.port });
  logger.info(describeConfig(config), 'alfred-api no ar');

  let stopping = false;
  const shutdown = (signal: string): void => {
    if (stopping) return;
    stopping = true;
    logger.info({ signal }, 'encerrando');
    const force = setTimeout(() => {
      logger.error({}, 'encerramento passou do prazo; saindo à força');
      process.exit(1);
    }, SHUTDOWN_GRACE_MS);
    force.unref();
    app
      .close()
      .then(() => pool.end())
      .then(() => process.exit(0))
      .catch((err: unknown) => {
        logger.error({ err }, 'falha ao encerrar');
        process.exit(1);
      });
  };
  process.once('SIGTERM', () => shutdown('SIGTERM'));
  process.once('SIGINT', () => shutdown('SIGINT'));
}

/** A senha da URL de conexão, para o logger removê-la de qualquer mensagem de erro. */
function secretsOf(databaseUrl: string): string[] {
  const { password } = new URL(databaseUrl);
  return password ? [decodeURIComponent(password)] : [];
}

main().catch((error: unknown) => {
  // A mensagem de ConfigError nunca contém valores; as de bibliotecas passam pelo filtro de padrões sensíveis.
  const text = error instanceof Error ? error.message : String(error);
  process.stderr.write(
    `alfred-api não subiu: ${error instanceof ConfigError ? text : createScrubber().text(text)}\n`,
  );
  process.exit(1);
});
