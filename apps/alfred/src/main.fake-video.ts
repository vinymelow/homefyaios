/**
 * Ponto de entrada do serviço `fake-video` (ADR-041, ponto 11; mesmo desenho do `fake-shopify`, do `fake-evolution` e do
 * `fake-ultravox`, ADR-037): o provedor de vídeo FALSO atrás de HTTP, com os protocolos da Kling e do Veo, o mesmo para o
 * `alfred-executor` que envia e consulta e para o teste que confere o que foi cobrado, como seria o de verdade. Só em desenvolvimento
 * e teste (INV-013): com conectores reais, ou fora de `ALFRED_ENV=local`, ele recusa subir. Não fala com o banco, não guarda chave de
 * verdade (recusa qualquer `*_WRITE`, INV-001) e só atende a rede interna.
 */
import { ConfigError, loadFakeVideoConfig } from './config';
import { FakeVideoServer } from './connectors/video/fake/server';
import { startFakeVideoService } from './connectors/video/fake/service';
import { createLogger } from './lib/log';
import { createScrubber } from './lib/redact';
import { installShutdown } from './lib/shutdown';

const SHUTDOWN_GRACE_MS = 10_000;

async function main(): Promise<void> {
  const shutdown = installShutdown({ graceMs: SHUTDOWN_GRACE_MS });
  const config = loadFakeVideoConfig(); // lança ConfigError com TODOS os problemas
  const logger = createLogger({ level: config.logLevel, service: 'fake-video' });
  shutdown.useLogger(logger);

  const service = await startFakeVideoService({
    host: config.host,
    port: config.port,
    server: new FakeVideoServer({ settings: config.settings }),
    ...(config.publicUrl === null ? {} : { publicUrl: config.publicUrl }),
    logger,
  });

  logger.info(
    { env: config.env, escuta: service.url, comportamento: service.server.settings },
    'fake-video no ar (SÓ desenvolvimento e teste)',
  );

  shutdown.arm(async () => {
    await service.close();
  });
}

main().catch((error: unknown) => {
  const text = error instanceof Error ? error.message : String(error);
  process.stderr.write(
    `fake-video não subiu: ${error instanceof ConfigError ? text : createScrubber().text(text)}\n`,
  );
  process.exit(1);
});
