/**
 * Ponto de entrada do serviço `fake-meta` (ADR-047 ponto 3; mesmo desenho do `fake-winninghunter`, ADR-037): a Meta FALSA atrás de HTTP,
 * a mesma para o `alfred-scheduler` (que ingere), para o `alfred-executor` (que cria rascunhos pausados) e para o teste que confere o que
 * aconteceu. Só em desenvolvimento e teste (INV-013): com conectores reais, ou fora de `ALFRED_ENV=local`, ele recusa subir. Não fala com
 * o banco, não guarda token de verdade e só atende à rede interna.
 */
import { ConfigError, loadFakeMetaConfig } from './config';
import { FakeMeta } from './connectors/meta/fake/server';
import { startFakeMetaService } from './connectors/meta/fake/service';
import { createLogger } from './lib/log';
import { createScrubber } from './lib/redact';
import { installShutdown } from './lib/shutdown';

const SHUTDOWN_GRACE_MS = 10_000;

async function main(): Promise<void> {
  const shutdown = installShutdown({ graceMs: SHUTDOWN_GRACE_MS });
  const config = loadFakeMetaConfig(); // lança ConfigError com TODOS os problemas
  const logger = createLogger({ level: config.logLevel, service: 'fake-meta' });
  shutdown.useLogger(logger);

  const service = await startFakeMetaService({
    host: config.host,
    port: config.port,
    server: new FakeMeta(),
    logger,
  });

  logger.info(
    { env: config.env, escuta: service.url },
    'fake-meta no ar (SÓ desenvolvimento e teste)',
  );

  shutdown.arm(async () => {
    await service.close();
  });
}

main().catch((error: unknown) => {
  const text = error instanceof Error ? error.message : String(error);
  process.stderr.write(
    `fake-meta não subiu: ${error instanceof ConfigError ? text : createScrubber().text(text)}\n`,
  );
  process.exit(1);
});
