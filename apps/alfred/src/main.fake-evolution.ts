/**
 * Ponto de entrada do serviço `fake-evolution` (ADR-039 ponto 10; mesmo desenho do `fake-shopify`, ADR-037): a Evolution FALSA
 * atrás de HTTP, a mesma para o executor que envia e para o "celular do dono" que responde, como seria a de verdade. Só em
 * desenvolvimento e teste (INV-013): com conectores reais, ou fora de `ALFRED_ENV=local`, ele recusa subir. Não fala com o banco,
 * não guarda segredo de WhatsApp de verdade e só atende a rede interna.
 */
import { ConfigError, loadFakeEvolutionConfig, maskNumber } from './config';
import { FakeEvolutionServer } from './connectors/evolution/fake';
import { startFakeEvolutionService } from './connectors/evolution/fake/service';
import { createLogger } from './lib/log';
import { createScrubber } from './lib/redact';
import { installShutdown } from './lib/shutdown';

const SHUTDOWN_GRACE_MS = 10_000;

async function main(): Promise<void> {
  const shutdown = installShutdown({ graceMs: SHUTDOWN_GRACE_MS });
  const config = loadFakeEvolutionConfig(); // lança ConfigError com TODOS os problemas
  const logger = createLogger({
    level: config.logLevel,
    service: 'fake-evolution',
    secrets: config.webhook ? [config.webhook.secret] : [],
  });
  shutdown.useLogger(logger);

  const service = await startFakeEvolutionService({
    host: config.host,
    port: config.port,
    server: new FakeEvolutionServer({ operatorDigits: config.operatorDigits }),
    ...(config.webhook ? { webhook: config.webhook } : {}),
    logger,
  });

  logger.info(
    {
      env: config.env,
      escuta: service.url,
      dono: maskNumber(config.operatorDigits),
      webhook: config.webhook ? `entrega em ${config.webhook.url}` : 'sem entrega',
    },
    'fake-evolution no ar (SÓ desenvolvimento e teste)',
  );

  shutdown.arm(async () => {
    await service.idle();
    await service.close();
  });
}

main().catch((error: unknown) => {
  const text = error instanceof Error ? error.message : String(error);
  process.stderr.write(
    `fake-evolution não subiu: ${error instanceof ConfigError ? text : createScrubber().text(text)}\n`,
  );
  process.exit(1);
});
