/**
 * O `alfred-executor` da pilha de teste, ligado e desligado pelo spec do M3 (e2e/tests/m3.spec.ts). A pilha sobe SEM ele: os
 * marcos anteriores provam que aprovar uma página não escreve nada (INV-002), e o executor é quem, uma vez ligado, cumpre o que
 * já está liberado. Parar o executor é seguro (INV-011): o que estava liberado espera, e a varredura o retoma ao voltar.
 */
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { startExecutorContainer, stopExecutorContainer } from './compose';
import { COMPOSE, FAKE_EVOLUTION_URL, FAKE_SHOPIFY_URL, ROLE_DB_URL } from './env';
import { REPO, RUN_DIR, start, stop, waitUntil, type Proc } from './processes';

let native: Proc | null = null;

/** A linha que o processo escreve quando terminou de subir e está trabalhando (a fila registrada, a varredura armada). */
const READY = 'alfred-executor no ar';

export async function startExecutor(): Promise<void> {
  if (COMPOSE) {
    await startExecutorContainer();
    return;
  }
  if (native && native.child.exitCode === null) return;
  const proc = start(
    'alfred-executor',
    process.execPath,
    ['--import', 'tsx', join('apps', 'alfred', 'src', 'main.executor.ts')],
    {
      NODE_ENV: 'development',
      ALFRED_ENV: 'local',
      LOG_LEVEL: 'info',
      CONNECTORS_MODE: 'fake',
      DATABASE_URL: ROLE_DB_URL('executor_rw'),
      SHOPIFY_FAKE_URL: FAKE_SHOPIFY_URL,
      // O WhatsApp FALSO: o enviador X3 manda por ele, e o teste lê o que saiu (ADR-039).
      EVOLUTION_FAKE_URL: FAKE_EVOLUTION_URL,
      // Varredura curta: o que o aviso do Ledger não entregou, o executor acha sozinho em segundos (no padrão são 30 s).
      EXECUTOR_SWEEP_SECONDS: '5',
      // Ritmo de teste do enviador X3 (os padrões protegem o número de verdade: 1,5 s entre mensagens, varredura de 30 s).
      X3_MIN_GAP_MS: '0',
      X3_SWEEP_SECONDS: '5',
    },
    REPO,
  );
  native = proc;
  await waitUntil(
    'alfred-executor',
    async () => {
      if (proc.child.exitCode !== null) {
        throw new Error(
          `alfred-executor encerrou (código ${proc.child.exitCode}); veja e2e/.run/alfred-executor.log`,
        );
      }
      return readFileSync(join(RUN_DIR, 'alfred-executor.log'), 'utf8').includes(READY);
    },
    60_000,
  );
}

export async function stopExecutor(): Promise<void> {
  if (COMPOSE) {
    await stopExecutorContainer();
    return;
  }
  if (!native) return;
  await stop(native);
  native = null;
}
