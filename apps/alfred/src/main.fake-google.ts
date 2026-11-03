/**
 * Ponto de entrada do serviço `fake-google` (M13; ADR-056; mesmo desenho do `fake-meta`, ADR-037): o Google FALSO do login do domínio do Jarvis atrás de
 * HTTP, o mesmo para o `alfred-api` (que troca o código e busca as chaves) e para o navegador do teste. Só em desenvolvimento e teste (INV-013): com
 * conectores reais, ou fora de `ALFRED_ENV=local`, ele recusa subir. Não fala com o banco e não guarda credencial de verdade.
 */
import { ConfigError, loadFakeGoogleConfig } from './config';
import { FakeGoogle } from './connectors/google-login/fake/server';
import { startFakeGoogleService } from './connectors/google-login/fake/service';
import { createLogger } from './lib/log';
import { createScrubber } from './lib/redact';
import { installShutdown } from './lib/shutdown';

const SHUTDOWN_GRACE_MS = 10_000;

async function main(): Promise<void> {
  const shutdown = installShutdown({ graceMs: SHUTDOWN_GRACE_MS });
  const config = loadFakeGoogleConfig(); // lança ConfigError com TODOS os problemas
  const logger = createLogger({ level: config.logLevel, service: 'fake-google' });
  shutdown.useLogger(logger);

  const service = await startFakeGoogleService({
    host: config.host,
    port: config.port,
    server: await FakeGoogle.create({
      origin: config.origin,
      browserOrigin: config.browserOrigin,
      app: config.app,
    }),
    logger,
  });

  logger.info(
    { env: config.env, escuta: service.url, emissor: config.origin },
    'fake-google no ar (SÓ desenvolvimento e teste)',
  );

  shutdown.arm(async () => {
    await service.close();
  });
}

main().catch((error: unknown) => {
  const text = error instanceof Error ? error.message : String(error);
  process.stderr.write(
    `fake-google não subiu: ${error instanceof ConfigError ? text : createScrubber().text(text)}\n`,
  );
  process.exit(1);
});
