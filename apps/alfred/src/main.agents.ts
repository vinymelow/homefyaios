/**
 * Ponto de entrada do processo `alfred-agents` (IMPLEMENTATION.md §4.1, §8; ADR-034). Roda os agentes com LLM (A1 a A10) e mais
 * nada:
 *  - conecta como `agents_rw`: lê o catálogo e insere o que os agentes produzem (artefatos, fatos, evidências, custos, eventos).
 *    Não toca política, aprovação, limite, execução nem kill switch (só lê o nível);
 *  - não recebe NENHUMA credencial de escrita (INV-001): o boot recusa uma variável terminada em `_WRITE`;
 *  - o modelo é uma PORTA (`AgentRunner`): em modo falso (padrão, INV-013) os roteiros determinísticos respondem, sem chave nem
 *    custo; em modo real, o Claude Agent SDK com a chave da Anthropic, num subprocesso com ambiente mínimo (INV-008);
 *  - recusa subir se o prompt de algum agente mudou sem o `prompts.lock.json` mudar junto (a avaliação do §15.3 é obrigatória).
 */
import { createPool } from '@homefy/db';
import { assembleAll, checkLock, readLock } from './agents/prompts';
import { PromptOverlay } from './agents/overlay';
import { FakeAgentRunner } from './agents/runner.fake';
import type { AgentRunner } from './agents/runner';
import { loadSdk, SdkAgentRunner } from './agents/runner.sdk';
import { AgentRuntime } from './agents/runtime';
import { registerCreativeAuditWorker } from './agents/audit-worker';
import { registerAgentWorker } from './agents/worker';
import { FixturePageFetcher } from './agents/web/fixture-fetcher';
import { HttpPageFetcher, type PageFetcher } from './agents/web/fetch';
import { createWinningHunterReaderFor } from './connectors/winninghunter';
import { ConfigError, loadAgentsConfig } from './config';
import { loadDiscoveryConfig } from './discovery/config';
import { DISCOVERY_QUEUES } from './discovery/queues';
import { INSIGHT_QUEUES } from './insights/queues';
import { registerInsightRetroWorker } from './insights/workers';
import { registerRetentionDraftWorker } from './retention/worker';
import { registerCustomAgentWorker, registerInstructorWorker } from './learning/worker';
import { agentsOfPlaybooks, playbookDependents } from './agents/dependencies';
import { loadPlaybooks } from './orchestrator/playbook-loader';
import { LEARNING_QUEUES } from './learning/queues';
import { registerDiscoveryWorker } from './discovery/worker';
import { CREATIVE_QUEUES } from './creatives/queues';
import { loadVideoProviders } from './creatives/video-providers';
import { mergeVaultEnv, vaultOnChange, watchVault } from './credentials/vault-reader';
import { AGENTS_PROBES } from './credentials/probes-agents';
import { credentialTestQueue } from './credentials/queues';
import { CredentialTester } from './credentials/tester';
import { registerCredentialTestWorker } from './credentials/worker';
import { createLogger } from './lib/log';
import { PgBossQueue } from './lib/queue';
import { queuePollSeconds } from './lib/queue-poll';
import { createScrubber } from './lib/redact';
import { installShutdown } from './lib/shutdown';
import { ORCHESTRATOR_QUEUES } from './orchestrator/queues';

/** Uma tarefa em andamento termina (ou estoura o prazo dela) antes de o processo sair. */
const SHUTDOWN_GRACE_MS = 30_000;

async function main(): Promise<void> {
  const shutdown = installShutdown({ graceMs: SHUTDOWN_GRACE_MS });
  // O cofre de credenciais (M7; ADR-045): com a chave privada deste processo no ambiente, o que o dono conectou no Painel vence a variável de ambiente.
  const vaultEnv = await mergeVaultEnv({ reader: 'agents', env: process.env });
  const config = loadAgentsConfig(vaultEnv.env); // lança ConfigError com TODOS os problemas

  const { password } = new URL(config.databaseUrl);
  // Tudo o que é segredo neste processo e não pode aparecer em nenhuma linha de log (INV-008).
  const secrets = [
    ...(password ? [decodeURIComponent(password)] : []),
    ...(config.anthropicApiKey ? [config.anthropicApiKey] : []),
  ];
  const logger = createLogger({ level: config.logLevel, service: 'agents', secrets });
  shutdown.useLogger(logger);
  const pool = createPool(config.databaseUrl, { max: 6, applicationName: 'alfred-agents' });
  logger.info(
    { cofre: vaultEnv.report, ativo: vaultEnv.enabled },
    'credenciais do cofre (só os nomes)',
  );
  // Girar, conectar ou revogar vale no próximo boot: o processo encerra com graça e o supervisor o sobe com a configuração nova.
  const onVaultChange = vaultOnChange(process.env); // valida no boot: um valor inválido não pode estourar depois, no vigia
  const vaultWatch = vaultEnv.enabled
    ? watchVault({
        pool,
        reader: 'agents',
        baseline: vaultEnv.fingerprint,
        onChange: () => {
          if (onVaultChange === 'log') {
            logger.warn(
              {},
              'o cofre de credenciais mudou: reinicie o processo para carregar as credenciais novas',
            );
            return;
          }
          logger.warn(
            {},
            'o cofre de credenciais mudou: encerrando para carregar as credenciais novas',
          );
          process.kill(process.pid, 'SIGTERM');
        },
        onError: (error) => logger.warn({ err: error }, 'o vigia do cofre falhou ao consultar'),
      })
    : null;

  const { rows } = await pool.query<{ role: string }>('SELECT session_user::text AS role');
  if (rows[0]?.role !== 'agents_rw') {
    throw new Error(
      `o alfred-agents precisa conectar como "agents_rw" (privilégio mínimo), mas conectou como "${rows[0]?.role ?? '?'}"`,
    );
  }

  // O prompt de cada agente é o texto montado (agente + skills + conhecimento) e o SHA-256 dele. Mudou sem o lock mudar?
  // Não sobe: a avaliação do agente (§15.3) é obrigatória antes de o prompt novo tocar um produto.
  // O teto e o que pesquisar vêm de arquivo; sem o bloco `research` o boot recusa (sem o teto, nada roda, INV-011).
  const discoveryConfig = loadDiscoveryConfig();
  const prompts = assembleAll();
  const drift = checkLock(prompts, readLock());
  if (drift.length > 0) {
    throw new Error(
      `prompts fora do prompts.lock.json (rode "alfred prompts --write" depois da avaliação):\n  - ${drift.map((p) => p.message).join('\n  - ')}`,
    );
  }

  const queue = new PgBossQueue({
    pool,
    logger,
    pollingIntervalSeconds: queuePollSeconds(process.env),
  });
  await queue.start();
  await queue.assertQueues([
    ORCHESTRATOR_QUEUES.agents,
    CREATIVE_QUEUES.audit,
    DISCOVERY_QUEUES.batch,
    INSIGHT_QUEUES.retro,
    LEARNING_QUEUES.instruct,
    LEARNING_QUEUES.run,
    credentialTestQueue('agents'),
  ]);

  let runner: AgentRunner;
  let fetcher: PageFetcher;
  if (config.connectorsMode === 'real') {
    runner = new SdkAgentRunner({
      sdk: await loadSdk(),
      apiKey: config.anthropicApiKey as string,
      logger,
    });
    fetcher = new HttpPageFetcher();
  } else {
    runner = new FakeAgentRunner();
    fetcher = new FixturePageFetcher();
  }
  const runtime = new AgentRuntime({
    pool,
    runner,
    fetcher,
    prompts,
    // M11 (ADR-049 §4): a camada de revisões aprovadas pelo dono sobre a base; `AGENT_OVERLAY=off` volta só aos arquivos.
    overlay: new PromptOverlay({ mode: config.agentOverlay }),
    settings: config.agents,
    // M11 (T-1109): os agentes criados pela tela, com os mesmos parâmetros para todos; e quem depende de quem (desativar um do playbook é código).
    customSettings: config.customAgents,
    dependents: playbookDependents(agentsOfPlaybooks(loadPlaybooks().all())),
    timeZone: config.timeZones.store,
    logger,
    // As durações que cada provedor de vídeo aceita entram no input do A6 (G-112); arquivo inválido impede o boot.
    videoProviders: loadVideoProviders(),
  });
  await registerAgentWorker({ jobs: queue, db: pool, runtime, logger });
  // M5-g (ADR-041 ponto 8): a auditoria de cada vídeo gerado, uma tarefa do A5 por vídeo, sem passo de playbook.
  await registerCreativeAuditWorker({ jobs: queue, db: pool, runtime, logger });
  // M5a (ADR-044, G-158): o lote semanal de descoberta roda AQUI, o único processo com a credencial de leitura do WinningHunter
  // (INV-001). `null` = conta não conectada (P-05): o lote fecha falho dizendo isso.
  await registerDiscoveryWorker({
    jobs: queue,
    db: pool,
    logger,
    deps: {
      pool,
      reader: createWinningHunterReaderFor(config.winningHunter),
      fetcher,
      analyzer: { analyze: (input) => runtime.analyzeDiscoveryCandidate(input) },
      config: discoveryConfig,
      timeZone: config.timeZones.store,
    },
  });

  // M11 (T-1116): o "testar conexão" do que só este processo abre do cofre (o token de leitura da Apify). Chamada só de leitura.
  await registerCredentialTestWorker({
    reader: 'agents',
    jobs: queue,
    db: pool,
    tester: new CredentialTester({
      reader: 'agents',
      pool,
      env: process.env,
      probes: AGENTS_PROBES,
      logger,
      actor: 'agent:A2',
    }),
    logger,
  });

  // M7 (G-176, G-177): a retro semanal do A8. O agendador calculou a semana; aqui o A8 a explica (a chave do modelo só existe neste processo).
  await registerInsightRetroWorker({ jobs: queue, db: pool, runtime, logger });

  // M7 (G-179): o A9 escreve UM fluxo de e-mail por pedido do dono. Só rascunho: o dono cola no Klaviyo (nenhuma credencial do Klaviyo existe aqui, INV-001).
  await registerRetentionDraftWorker({ jobs: queue, db: pool, runtime, logger });

  // M11 (ADR-049; T-1104): o Instrutor transforma a queixa aprovada numa lição (ou num pedido de construção). Só propõe: aplicar é do dono, pela API.
  await registerInstructorWorker({ jobs: queue, db: pool, runtime, logger });
  // M11 (T-1109): o "Rodar" de um agente criado pela tela. Só ferramentas de leitura e um contrato genérico; a proposta vira cartão do dono.
  await registerCustomAgentWorker({ jobs: queue, db: pool, runtime, logger });

  logger.info(
    {
      env: config.env,
      nodeEnv: config.nodeEnv,
      conectores: config.connectorsMode,
      modelo: runner.mode === 'sdk' ? 'Claude (SDK)' : 'roteiros falsos (sem modelo, sem custo)',
      agentes: Object.fromEntries(
        Object.entries(config.agents).map(([id, s]) => [
          id,
          `${s.model}, ${s.maxTurns} turnos, ${s.maxBudgetMicros} µUS$`,
        ]),
      ),
      prompts: Object.fromEntries([...prompts].map(([id, p]) => [id, p.hash.slice(0, 12)])),
      camada:
        config.agentOverlay === 'on'
          ? 'revisões aprovadas sobre a base'
          : 'desligada (AGENT_OVERLAY=off)',
    },
    'alfred-agents no ar',
  );

  shutdown.arm(async () => {
    vaultWatch?.stop();
    await queue.stop();
    await pool.end();
  });
}

main().catch((error: unknown) => {
  const text = error instanceof Error ? error.message : String(error);
  process.stderr.write(
    `alfred-agents não subiu: ${error instanceof ConfigError ? text : createScrubber().text(text)}\n`,
  );
  process.exit(1);
});
