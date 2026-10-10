/**
 * Ferramentas de operação, executadas NO SERVIDOR (não existe rota HTTP para nada disto):
 *
 *   docker compose exec alfred-api node dist/cli.js bootstrap
 *   docker compose run --rm migrate            (node dist/cli.js migrate)
 *
 * `bootstrap` imprime o código de uso único que autoriza o registro de passkey. O código vai só para a saída
 * padrão do terminal, nunca para o logger, e o banco guarda apenas o HMAC dele.
 * `migrate` sobe as migrações, instala as filas, reaplica a matriz de privilégios e define a senha de cada papel
 * (§17.2). Roda como administrador do banco, em contêiner avulso, antes de subir os processos.
 */
import { existsSync } from 'node:fs';
import { join } from 'node:path';
import { createPool, migrateAll, provisionRoles, ROLE_NAMES, verifyGrants } from '@homefy/db';
import { issueBootstrapCode, BOOTSTRAP_TTL_MINUTES } from './auth/bootstrap';
import { activePasskeys } from './auth/passkeys';
import { loadApiConfig, loadMigrateConfig } from './config';
import { createScrubber } from './lib/redact';
import { allQueueSpecs } from './queues';

const USAGE = [
  'uso: alfred <comando>',
  '  bootstrap   imprime o código de uso único para registrar a primeira passkey',
  '  migrate     sobe as migrações e as filas, reaplica os privilégios e define as senhas dos papéis',
  '',
].join('\n');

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

/**
 * Onde estão as migrações SQL: `MIGRATIONS_DIR`, ou a pasta `migrations/` ao lado do código empacotado (a imagem a
 * traz junto do `dist/`), ou, rodando do código-fonte, a do pacote `@homefy/db`.
 */
function migrationsDir(): string | undefined {
  const fromEnv = process.env.MIGRATIONS_DIR?.trim();
  if (fromEnv) return fromEnv;
  const bundled = join(import.meta.dirname, 'migrations');
  return existsSync(bundled) ? bundled : undefined;
}

async function migrate(): Promise<void> {
  const config = loadMigrateConfig();
  const admin = createPool(config.databaseUrl, { max: 2, applicationName: 'alfred-migrate' });
  try {
    const dir = migrationsDir();
    // As filas (com a política de tentativas de cada uma) são DDL: só o administrador as cria. Fila nova no código
    // exige migrar de novo, e o processo que depende dela recusa subir enquanto ela não existir.
    const queues = allQueueSpecs();
    const applied = await migrateAll(admin, { ...(dir === undefined ? {} : { dir }), queues });
    await provisionRoles(admin, { ...config.rolePasswords });
    // A prova de que o banco ficou como a matriz manda: o que o /readyz vai conferir a cada requisição.
    const drift = await verifyGrants(admin);
    if (drift.length > 0) {
      throw new Error(
        `privilégios fora da matriz depois da migração:\n  - ${drift.join('\n  - ')}`,
      );
    }
    process.stdout.write(
      `${applied.length === 0 ? 'Nenhuma migração pendente.' : `Migrações aplicadas: ${applied.join(', ')}.`}\n` +
        `Papéis prontos: ${ROLE_NAMES.join(', ')}.\n` +
        `Filas prontas: ${queues.map((q) => q.name).join(', ')}.\n`,
    );
  } finally {
    await admin.end();
  }
}

const commands: Record<string, () => Promise<void>> = { bootstrap, migrate };

/** Os segredos que este processo conhece, para nenhuma mensagem de erro (de biblioteca, do banco) os repetir. */
function knownSecrets(): string[] {
  const secrets: string[] = [];
  for (const [key, value] of Object.entries(process.env)) {
    if (!value) continue;
    if (
      key === 'SESSION_SECRET' ||
      key === 'SHOPIFY_CLIENT_SECRET' ||
      key === 'SHOPIFY_TOKEN_READ' ||
      key.startsWith('DB_PASSWORD_')
    ) {
      secrets.push(value);
    }
    if (key === 'DATABASE_URL' || key === 'MIGRATE_DATABASE_URL') {
      try {
        const { password } = new URL(value);
        if (password) secrets.push(decodeURIComponent(password));
      } catch {
        /* URL inválida: a validação da configuração é quem reclama */
      }
    }
  }
  return secrets;
}

const name = process.argv[2];
const command = name ? commands[name] : undefined;
if (!command) {
  process.stderr.write(USAGE);
  process.exit(name ? 2 : 0);
} else {
  command().catch((error: unknown) => {
    const text = error instanceof Error ? error.message : String(error);
    process.stderr.write(`alfred ${name}: ${createScrubber(knownSecrets()).text(text)}\n`);
    process.exit(1);
  });
}
