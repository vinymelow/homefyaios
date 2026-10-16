/**
 * Ponto de entrada do serviço `fake-ultravox` (ADR-040 ponto 8; mesmo desenho do `fake-evolution` e do `fake-shopify`, ADR-037): a
 * Ultravox FALSA atrás de HTTP, a mesma para o `alfred-api` que cria a chamada e para o teste que faz o papel do modelo, como seria a
 * de verdade. Só em desenvolvimento e teste (INV-013): com conectores reais, ou fora de `ALFRED_ENV=local`, ele recusa subir. Não fala
 * com o banco, não guarda chave de verdade (recusa até a `ULTRAVOX_API_KEY`, INV-026) e só atende a rede interna.
 */
import { ConfigError, loadFakeUltravoxConfig } from './config';
import { FakeUltravox } from './connectors/ultravox/fake/server';
import { startFakeUltravoxService } from './connectors/ultravox/fake/service';
import { createLogger } from './lib/log';
import { createScrubber } from './lib/redact';
import { installShutdown } from './lib/shutdown';

const SHUTDOWN_GRACE_MS = 10_000;

async function main(): Promise<void> {
  const shutdown = installShutdown({ graceMs: SHUTDOWN_GRACE_MS });
  const config = loadFakeUltravoxConfig(); // lança ConfigError com TODOS os problemas
  const logger = createLogger({ level: config.logLevel, service: 'fake-ultravox' });
  shutdown.useLogger(logger);

  const service = await startFakeUltravoxService({
    host: config.host,
    port: config.port,
    server: new FakeUltravox(),
    ...(config.toolsOrigin === null ? {} : { toolsOrigin: config.toolsOrigin }),
    logger,
  });

  logger.info(
    {
      env: config.env,
      escuta: service.url,
      ferramentasEm: config.toolsOrigin ?? 'o endereço de cada definição',
    },
    'fake-ultravox no ar (SÓ desenvolvimento e teste)',
  );

  shutdown.arm(async () => {
    await service.close();
  });
}

main().catch((error: unknown) => {
  const text = error instanceof Error ? error.message : String(error);
  process.stderr.write(
    `fake-ultravox não subiu: ${error instanceof ConfigError ? text : createScrubber().text(text)}\n`,
  );
  process.exit(1);
});
