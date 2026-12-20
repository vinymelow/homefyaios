/**
 * Ponto de entrada do serviço `fake-meta-social` (M15; ADR-073 ponto 6; T-1611): a Meta das DMs FALSA atrás de HTTP. O `alfred-executor` (o
 * X6) envia por ela com o adaptador de verdade, e o teste confere o que chegou. Só em desenvolvimento e teste (INV-013): com conectores reais,
 * ou fora de `ALFRED_ENV=local`, ele recusa subir. Não fala com o banco e não guarda token.
 */
import { ConfigError, loadFakeMetaSocialConfig } from './config';
import { startFakeMetaSocialService } from './connectors/meta-social/fake/service';
import { createLogger } from './lib/log';
import { createScrubber } from './lib/redact';
import { installShutdown } from './lib/shutdown';

const SHUTDOWN_GRACE_MS = 10_000;

async function main(): Promise<void> {
  const shutdown = installShutdown({ graceMs: SHUTDOWN_GRACE_MS });
  const config = loadFakeMetaSocialConfig(); // lança ConfigError com TODOS os problemas
  const logger = createLogger({ level: config.logLevel, service: 'fake-meta-social' });
  shutdown.useLogger(logger);

  const service = await startFakeMetaSocialService({
    host: config.host,
    port: config.port,
    logger,
  });
  logger.info(
    { env: config.env, escuta: service.url },
    'fake-meta-social no ar (SÓ desenvolvimento e teste)',
  );
  shutdown.arm(async () => {
    await service.close();
  });
}

main().catch((error: unknown) => {
  const text = error instanceof Error ? error.message : String(error);
  process.stderr.write(
    `fake-meta-social não subiu: ${error instanceof ConfigError ? text : createScrubber().text(text)}\n`,
  );
  process.exit(1);
});
