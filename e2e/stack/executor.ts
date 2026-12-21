/**
 * O `alfred-executor` da pilha de teste, ligado e desligado pelo spec do M3 (e2e/tests/m3.spec.ts). A pilha sobe SEM ele: os
 * marcos anteriores provam que aprovar uma página não escreve nada (INV-002), e o executor é quem, uma vez ligado, cumpre o que
 * já está liberado. Parar o executor é seguro (INV-011): o que estava liberado espera, e a varredura o retoma ao voltar.
 */
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { startExecutorContainer, stopExecutorContainer } from './compose';
import {
  COMPOSE,
  FAKE_EVOLUTION_URL,
  FAKE_META_ACCOUNT,
  FAKE_META_URL,
  FAKE_META_SOCIAL_URL,
  META_SOCIAL_IG_USER_ID,
  META_SOCIAL_PAGE_ID,
  FAKE_R2_URL,
  FAKE_SHOPIFY_URL,
  FAKE_VIDEO_URL,
  RESOURCES_DIR,
  ROLE_DB_URL,
  VAULT_PRIVATE_KEY,
} from './env';
import { REPO, RUN_DIR, start, stop, waitUntil, type Proc } from './processes';

/** A CLI falsa da Dreamina, rodada pelo executor nativo com o tsx (a pilha de imagens usa a empacotada, `dist/main.fake-dreamina.js`). */
export const DREAMINA_FAKE_CLI = join(REPO, 'apps', 'alfred', 'src', 'main.fake-dreamina.ts');
/** O "volume privado" do executor nativo: a sessão da CLI falsa, os registros e o diário de chamadas. */
export const DREAMINA_HOME = join(RUN_DIR, 'dreamina');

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
      // O vídeo FALSO (M5; ADR-041 ponto 14): a Kling pelo adaptador de verdade contra o `fake-video`, e o arquivo no `fake-r2`. O X5 só gera
      // com a licença da Kling confirmada, que está na cópia dos recursos (P3). Ritmo de teste: consulta a cada segundo (no padrão, a cada 30 s).
      VIDEO_PROVIDER: 'kling,dreamina',
      VIDEO_FAKE_URL: FAKE_VIDEO_URL,
      // A Dreamina (M11; ADR-050) pela CLI FALSA (a de verdade gastaria créditos, INV-013), com a sessão numa pasta só do executor. O "dono"
      // autoriza o login sozinho 8 s depois de o código aparecer (dá tempo de a tela mostrá-lo).
      DREAMINA_CLI: DREAMINA_FAKE_CLI,
      DREAMINA_HOME: DREAMINA_HOME,
      DREAMINA_FAKE_APPROVE_MS: '8000',
      // Uma rodada inteira (15 vídeos de 10 s a 185 créditos/s) cabe nos créditos da conta falsa.
      DREAMINA_FAKE_CREDITS: '100000',
      R2_ENDPOINT: FAKE_R2_URL,
      X5_POLL_SECONDS: '1',
      X5_SWEEP_SECONDS: '5',
      // A imagem FALSA (M5b; ADR-046): o provedor de processo, sem rede nem chave; o arquivo vai para o mesmo `fake-r2`.
      IMAGE_PROVIDER: 'fake',
      // Os anúncios (M6; ADR-047): o X2 cria rascunhos PAUSADOS na Meta FALSA, com o token de escrita dela.
      META_MCP_FAKE_URL: FAKE_META_URL,
      META_AD_ACCOUNT_ID: FAKE_META_ACCOUNT,
      // O Klaviyo (T-730; ADR-071): com CONNECTORS_MODE=fake, ter a chave liga o X3 do rascunho com o escritor FALSO (sem rede); o valor
      // é um marcador de teste, não uma chave.
      KLAVIYO_API_KEY_WRITE: 'pk_e2e_fake_klaviyo_key',
      // As DMs (M15; T-1611): o X6 envia pela Meta falsa de rede; o token da Página o dono salva em Conexões (cofre), como no Compose.
      META_SOCIAL_FAKE_URL: FAKE_META_SOCIAL_URL,
      META_SOCIAL_PAGE_ID,
      // G-243: o X6 acha o id do Reel colado só pelo link, nas mídias desta conta (na Meta falsa).
      META_SOCIAL_IG_USER_ID,
      // O cofre (M7), como no Compose (executor.env): a chave PRIVADA só deste processo; o vigia só avisa (o teste reinicia o executor).
      VAULT_PRIVATE_KEY_EXECUTOR: VAULT_PRIVATE_KEY('executor'),
      VAULT_ON_CHANGE: 'log',
      RESOURCES_DIR: RESOURCES_DIR(),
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
