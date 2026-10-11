/**
 * Ponto de entrada do serviço `fake-shopify` (ADR-037): a Shopify FALSA atrás de HTTP, a mesma loja para o agendador, o
 * executor e quem mais precise, como seria a loja de verdade. Só em desenvolvimento e teste (INV-013): com conectores reais,
 * ou fora de `ALFRED_ENV=local`, ele recusa subir. Não fala com o banco, não guarda segredo de loja e só atende a rede interna.
 */
import { loadFakeShopifyConfig, ConfigError } from './config';
import { startFakeShopifyService } from './connectors/shopify/fake/service';
import { createLogger } from './lib/log';
import { createScrubber } from './lib/redact';
import { installShutdown } from './lib/shutdown';

const SHUTDOWN_GRACE_MS = 10_000;

async function main(): Promise<void> {
  const shutdown = installShutdown({ graceMs: SHUTDOWN_GRACE_MS });
  const config = loadFakeShopifyConfig(); // lança ConfigError com TODOS os problemas
  const logger = createLogger({
    level: config.logLevel,
    service: 'fake-shopify',
    secrets: config.webhook ? [config.webhook.secret] : [],
  });
  shutdown.useLogger(logger);

  const service = await startFakeShopifyService({
    host: config.host,
    port: config.port,
    ...(config.webhook ? { webhook: config.webhook } : {}),
    logger,
  });

  logger.info(
    {
      env: config.env,
      escuta: service.url,
      produtos: service.server.store.counts(),
      webhook: config.webhook ? `entrega em ${config.webhook.url}` : 'sem entrega',
    },
    'fake-shopify no ar (SÓ desenvolvimento e teste)',
  );

  shutdown.arm(async () => {
    await service.idle();
    await service.close();
  });
}

main().catch((error: unknown) => {
  const text = error instanceof Error ? error.message : String(error);
  process.stderr.write(
    `fake-shopify não subiu: ${error instanceof ConfigError ? text : createScrubber().text(text)}\n`,
  );
  process.exit(1);
});
