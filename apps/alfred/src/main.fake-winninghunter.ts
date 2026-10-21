/**
 * Ponto de entrada do serviço `fake-winninghunter` (ADR-044 §4; mesmo desenho do `fake-video` e do `fake-r2`, ADR-037): o
 * WinningHunter FALSO atrás de HTTP, o mesmo para o `alfred-agents` (que busca) e para o teste que confere o que foi buscado e
 * quanto crédito sobrou. Só em desenvolvimento e teste (INV-013): com conectores reais, ou fora de `ALFRED_ENV=local`, ele recusa
 * subir. Não fala com o banco, não guarda chave de verdade e só atende a rede interna.
 */
import { ConfigError, loadFakeWinningHunterConfig } from './config';
import { FakeWinningHunter } from './connectors/winninghunter/fake/server';
import { startFakeWinningHunterService } from './connectors/winninghunter/fake/service';
import { createLogger } from './lib/log';
import { createScrubber } from './lib/redact';
import { installShutdown } from './lib/shutdown';

const SHUTDOWN_GRACE_MS = 10_000;

async function main(): Promise<void> {
  const shutdown = installShutdown({ graceMs: SHUTDOWN_GRACE_MS });
  const config = loadFakeWinningHunterConfig(); // lança ConfigError com TODOS os problemas
  const logger = createLogger({ level: config.logLevel, service: 'fake-winninghunter' });
  shutdown.useLogger(logger);

  const service = await startFakeWinningHunterService({
    host: config.host,
    port: config.port,
    server: new FakeWinningHunter(),
    logger,
  });

  logger.info(
    { env: config.env, escuta: service.url },
    'fake-winninghunter no ar (SÓ desenvolvimento e teste)',
  );

  shutdown.arm(async () => {
    await service.close();
  });
}

main().catch((error: unknown) => {
  const text = error instanceof Error ? error.message : String(error);
  process.stderr.write(
    `fake-winninghunter não subiu: ${error instanceof ConfigError ? text : createScrubber().text(text)}\n`,
  );
  process.exit(1);
});
