/**
 * A CLI `dreamina-canvas` FALSA como programa (M11, T-1110; ADR-050; INV-013): o `alfred-executor` a roda no lugar do binário oficial quando os
 * conectores são falsos (`DREAMINA_CLI` aponta para este arquivo, já empacotado em `dist/main.fake-dreamina.js`). Só responde com
 * `DREAMINA_FAKE=1` no ambiente, que o executor põe apenas no modo falso: nunca se passa pela CLI de verdade em produção.
 */
import { fakeDreamina } from './connectors/video/dreamina/fake/cli';

async function main(): Promise<void> {
  if (process.env.DREAMINA_FAKE !== '1') {
    process.stderr.write(
      'dreamina-canvas falsa: só roda com DREAMINA_FAKE=1 (conectores falsos, INV-013)\n',
    );
    process.exit(64);
  }
  const out = await fakeDreamina(process.argv.slice(2), process.env);
  process.stdout.write(out.stdout);
  process.exitCode = out.exitCode;
}

main().catch((error: unknown) => {
  process.stderr.write(
    `dreamina-canvas falsa falhou: ${error instanceof Error ? error.message : String(error)}\n`,
  );
  process.exit(1);
});
