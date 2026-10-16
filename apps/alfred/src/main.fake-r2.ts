/**
 * Ponto de entrada do serviço `fake-r2` (ADR-041, ponto 11; mesmo desenho do `fake-shopify`, do `fake-evolution`, do `fake-ultravox` e do
 * `fake-video`, ADR-037): o armazenamento S3 FALSO atrás de HTTP, o mesmo para o `alfred-executor` que escreve (par de chaves de
 * escrita) e para o `alfred-api` que lê (par de leitura), como seria o R2 de verdade. Só em desenvolvimento e teste (INV-013): com
 * conectores reais, ou fora de `ALFRED_ENV=local`, ele recusa subir. Não fala com o banco, não guarda chave de verdade e só atende a
 * rede interna. Não tem `DELETE` (INV-006).
 */
import { ConfigError, loadFakeR2Config } from './config';
import { startFakeR2Service } from './connectors/storage/fake/service';
import { createLogger } from './lib/log';
import { createScrubber } from './lib/redact';
import { installShutdown } from './lib/shutdown';

const SHUTDOWN_GRACE_MS = 10_000;

async function main(): Promise<void> {
  const shutdown = installShutdown({ graceMs: SHUTDOWN_GRACE_MS });
  const config = loadFakeR2Config(); // lança ConfigError com TODOS os problemas
  const logger = createLogger({ level: config.logLevel, service: 'fake-r2' });
  shutdown.useLogger(logger);

  const service = await startFakeR2Service({
    host: config.host,
    port: config.port,
    bucket: config.bucket,
    logger,
  });

  logger.info(
    { env: config.env, escuta: service.url, bucket: config.bucket },
    'fake-r2 no ar (SÓ desenvolvimento e teste)',
  );

  shutdown.arm(async () => {
    await service.close();
  });
}

main().catch((error: unknown) => {
  const text = error instanceof Error ? error.message : String(error);
  process.stderr.write(
    `fake-r2 não subiu: ${error instanceof ConfigError ? text : createScrubber().text(text)}\n`,
  );
  process.exit(1);
});
