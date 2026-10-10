/**
 * Ferramentas de operação, executadas NO SERVIDOR (não existe rota HTTP para nada disto):
 *
 *   docker compose exec alfred-api node dist/cli.js bootstrap
 *
 * `bootstrap` imprime o código de uso único que autoriza o registro de passkey. O código vai só para a saída
 * padrão do terminal, nunca para o logger, e o banco guarda apenas o HMAC dele.
 */
import { createPool } from '@homefy/db';
import { issueBootstrapCode, BOOTSTRAP_TTL_MINUTES } from './auth/bootstrap';
import { activePasskeys } from './auth/passkeys';
import { loadApiConfig } from './config';

const USAGE =
  'uso: alfred <bootstrap>\n  bootstrap   imprime o código de uso único para registrar a primeira passkey\n';

async function bootstrap(): Promise<void> {
  const config = loadApiConfig();
  const pool = createPool(config.databaseUrl, { max: 2, applicationName: 'alfred-cli' });
  try {
    const hasPasskeys = (await activePasskeys(pool)).length > 0;
    const { code, expiresAt } = await issueBootstrapCode(pool, config.sessionSecret);
    const lines = [
      '',
      `Código de bootstrap (uso único, vale ${BOOTSTRAP_TTL_MINUTES} minutos, até ${expiresAt.toISOString()}):`,
      '',
      `    ${code}`,
      '',
      `Abra ${config.jarvisOrigin} e informe o código para registrar a passkey.`,
    ];
    if (hasPasskeys) {
      lines.push(
        '',
        'ATENÇÃO: já existe passkey registrada. Este código autoriza registrar OUTRA passkey (recuperação de acesso).',
        'Use só se você perdeu o acesso; ele invalida qualquer código anterior que ainda não tenha sido usado.',
      );
    }
    process.stdout.write(`${lines.join('\n')}\n\n`);
  } finally {
    await pool.end();
  }
}

const commands: Record<string, () => Promise<void>> = { bootstrap };

const name = process.argv[2];
const command = name ? commands[name] : undefined;
if (!command) {
  process.stderr.write(USAGE);
  process.exit(name ? 2 : 0);
} else {
  command().catch((error: unknown) => {
    process.stderr.write(
      `alfred ${name}: ${error instanceof Error ? error.message : String(error)}\n`,
    );
    process.exit(1);
  });
}
