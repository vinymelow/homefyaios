/**
 * Ponto de entrada do `alfred-updater` (M11; ADR-051 pontos 2 e 3; IMPLEMENTATION.md §17.6; ROADMAP T-1114).
 *
 * O único processo com o socket do Docker. Por isso é o mais fechado: não recebe credencial de plataforma nem chave do cofre (o boot recusa),
 * conecta como `updater_rw` (só o pedido de atualização e a saúde) e não tem rede para fora (na VPS, só a rede interna com o banco; quem baixa
 * as imagens do GHCR é o daemon). Não roda modelo de linguagem e só aceita a versão que ele mesmo viu publicada, pedida pelo dono com passkey.
 */
import { createPool } from '@homefy/db';
import { ConfigError, loadUpdaterConfig } from './config';
import { createLogger } from './lib/log';
import { createScrubber } from './lib/redact';
import { installShutdown } from './lib/shutdown';
import { DockerComposeOps } from './system/docker-ops';
import { FakeUpdaterOps } from './system/fake-ops';
import type { UpdaterOps } from './system/ops';
import { Updater } from './system/updater';

const SHUTDOWN_GRACE_MS = 15_000;

async function main(): Promise<void> {
  const shutdown = installShutdown({ graceMs: SHUTDOWN_GRACE_MS });
  const config = loadUpdaterConfig();
  const logger = createLogger({
    level: config.logLevel,
    service: 'updater',
    secrets: secretsOf(config.databaseUrl),
  });
  shutdown.useLogger(logger);
  const pool = createPool(config.databaseUrl, { max: 3, applicationName: 'alfred-updater' });

  const { rows } = await pool.query<{ role: string }>('SELECT session_user::text AS role');
  if (rows[0]?.role !== 'updater_rw') {
    throw new Error(
      `o alfred-updater precisa conectar como "updater_rw" (privilégio mínimo), mas conectou como "${rows[0]?.role ?? '?'}"`,
    );
  }

  const ops: UpdaterOps =
    config.mode === 'fake'
      ? new FakeUpdaterOps({
          current: config.fake.current,
          controlFile: config.fake.controlFile,
          stepMs: config.fake.stepMs,
        })
      : new DockerComposeOps({
          dir: config.homefyDir,
          repo: config.imageRepo,
          channel: config.channel,
          project: config.composeProject,
          logger,
        });
  const updater = new Updater({
    pool,
    ops,
    logger,
    settings: {
      requestTtlMinutes: config.requestTtlMinutes,
      healthTimeoutSeconds: config.healthTimeoutSeconds,
      // O falso relê o arquivo de controle a cada leitura (é de graça); o de verdade baixa a imagem do canal só no prazo.
      channelCheckMinutes: config.mode === 'fake' ? 0 : config.channelCheckMinutes,
      backupEveryHours: config.backupEveryHours,
      diskPath: config.mode === 'fake' ? '/' : config.homefyDir,
    },
  });

  let stopping = false;
  const inflight = new Set<Promise<unknown>>();
  const loop = (every: number, task: () => Promise<unknown>, what: string) => {
    const tick = (): void => {
      if (stopping) return;
      const run = task()
        .catch((error: unknown) => logger.error({ err: error }, `${what} falhou`))
        .finally(() => {
          inflight.delete(run);
          if (!stopping) setTimeout(tick, every * 1000);
        });
      inflight.add(run);
    };
    tick();
  };
  loop(config.sampleSeconds, () => updater.sample(), 'a leitura de saúde');
  loop(config.pollSeconds, () => updater.runOnce(), 'o atendimento do pedido de atualização');
  loop(
    config.pollSeconds,
    () => updater.checkRequested(),
    'a conferência do canal a pedido do dono',
  );

  logger.info(
    {
      modo: config.mode,
      pasta: config.homefyDir,
      imagens: config.mode === 'docker' ? `${config.imageRepo}/*:${config.channel}` : 'falsas',
      leituraDeSaude: `${config.sampleSeconds} s`,
      prazoDaSaude: `${config.healthTimeoutSeconds} s`,
      prazoDoPedido: `${config.requestTtlMinutes} min`,
      copiaDiaria:
        config.backupEveryHours === 0 ? 'desligada' : `a cada ${config.backupEveryHours} h`,
    },
    'alfred-updater no ar',
  );

  shutdown.arm(async () => {
    stopping = true;
    await Promise.all([...inflight]); // a etapa em andamento termina antes de sair
    await pool.end();
  });
}

function secretsOf(databaseUrl: string): string[] {
  const { password } = new URL(databaseUrl);
  return password ? [decodeURIComponent(password)] : [];
}

main().catch((error: unknown) => {
  const text = error instanceof Error ? error.message : String(error);
  process.stderr.write(
    `alfred-updater não subiu: ${error instanceof ConfigError ? text : createScrubber().text(text)}\n`,
  );
  process.exit(1);
});
