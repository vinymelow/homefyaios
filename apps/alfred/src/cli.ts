/**
 * Ferramentas de operação, executadas NO SERVIDOR (não existe rota HTTP para nada disto):
 *
 *   docker compose exec alfred-api node dist/cli.js bootstrap
 *   docker compose exec alfred-api node dist/cli.js invite       (M11, T-1115; `install.sh` o roda no fim)
 *   docker compose run --rm migrate            (node dist/cli.js migrate)
 *
 * `bootstrap` imprime o código de uso único que autoriza o registro de passkey. O código vai só para a saída
 * padrão do terminal, nunca para o logger, e o banco guarda apenas o HMAC dele.
 * `invite` imprime o LINK de convite de primeiro acesso (uso único, vale `AUTH_INVITE_TTL_MINUTES`): abrir no celular registra a passkey dele.
 * Com `--if-none`, não emite nada quando já existe passkey (o `install.sh` pode rodar de novo sem trocar o acesso de ninguém).
 * `migrate` sobe as migrações, instala as filas, reaplica a matriz de privilégios e define a senha de cada papel
 * (§17.2). Roda como administrador do banco, em contêiner avulso, antes de subir os processos.
 */
import { existsSync, readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { createPool, migrateAll, provisionRoles, ROLE_NAMES, verifyGrants } from '@homefy/db';
import {
  BOOTSTRAP_TTL_MINUTES,
  inviteOrigin,
  inviteUrl,
  issueAccessCode,
  issueBootstrapCode,
} from './auth/bootstrap';
import { activePasskeys } from './auth/passkeys';
import { assembleAll, buildLock, checkLock, readLock, writeLock } from './agents/prompts';
import { lexiconSourceHashes } from './audit/lexicon';
import { loadAgentsConfig, loadApiConfig, loadMigrateConfig } from './config';
import type { AgentSettings } from './agents/settings';
import { loadSdk, SdkAgentRunner } from './agents/runner.sdk';
import { ModelCaseJudge, runAgentEval } from './learning/eval-command';
import { resourceRoot } from './lib/resources';
import { createScrubber } from './lib/redact';
import { allQueueSpecs } from './queues';

const USAGE = [
  'uso: alfred <comando>',
  '  bootstrap   imprime o código de uso único para registrar a primeira passkey',
  '  invite      imprime o link de convite de primeiro acesso (--if-none: só se ainda não há passkey; --origin primary|public|<endereço>: onde o convite vale)',
  '  migrate     sobe as migrações e as filas, reaplica os privilégios e define as senhas dos papéis',
  '  prompts     confere os prompts dos agentes com .claude/prompts.lock.json (--write atualiza o lock)',
  '  eval <A#>   roda os casos de regressão do agente com o prompt de hoje e o modelo de verdade (M11; nunca na CI)',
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

const optionOf = (name: string): string | undefined => {
  const at = process.argv.indexOf(name);
  return at === -1 ? undefined : process.argv[at + 1];
};

/** O link de convite (M11, T-1115): uso único, com prazo; o segredo vai no fragmento do link, só para a saída padrão. */
async function invite(): Promise<void> {
  const config = loadApiConfig();
  const origin = inviteOrigin(config.webauthn.origins, optionOf('--origin'));
  const pool = createPool(config.databaseUrl, { max: 2, applicationName: 'alfred-cli' });
  try {
    const hasPasskeys = (await activePasskeys(pool)).length > 0;
    if (hasPasskeys && process.argv.includes('--if-none')) {
      process.stdout.write(
        'Acesso já configurado: há passkey registrada. Nenhum convite novo foi emitido.\n' +
          'Para outro aparelho: Jarvis → Configurações → "Convidar outro aparelho" (ou rode `alfred invite`).\n',
      );
      return;
    }
    const issued = await issueAccessCode(pool, config.sessionSecret, {
      kind: 'invite',
      ttlMinutes: config.system.inviteTtlMinutes,
      via: 'cli',
    });
    const lines = [
      '',
      `Convite de acesso (uso único, vale até ${issued.expiresAt.toISOString()}):`,
      '',
      `    ${inviteUrl(origin, issued.secret)}`,
      '',
      'Abra no celular e toque em "Criar passkey". Depois, no notebook: Configurações → "Convidar outro aparelho".',
    ];
    if (hasPasskeys) {
      lines.push(
        '',
        'ATENÇÃO: já existe passkey registrada. Este link autoriza registrar OUTRA (novo aparelho ou recuperação de acesso).',
        'Ele invalida qualquer convite ou código anterior que ainda não tenha sido usado.',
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

/**
 * `prompts`: o prompt de cada agente é o texto montado (agente + skills + conhecimento) e a versão é o hash dele (ADR-024). Sem
 * `--write`, confere o lock e falha (código 1) se algum prompt mudou sem avaliação nova; com `--write`, grava os hashes atuais
 * (um prompt que mudou volta a "sem avaliação": o lock nunca afirma que texto novo foi avaliado).
 */
async function prompts(): Promise<void> {
  const assembled = assembleAll();
  const before = readLock();
  // O léxico do Auditor deriva de arquivos do dono (G-29): o lock dele só existe no código-fonte (não vai para o pacote).
  const lexiconLock = join(import.meta.dirname, 'audit', 'lexicon.lock.json');
  const hasLexiconLock = existsSync(lexiconLock);
  if (process.argv.includes('--write')) {
    writeLock(buildLock(assembled, before));
    if (hasLexiconLock)
      writeFileSync(lexiconLock, `${JSON.stringify(lexiconSourceHashes(), null, 2)}\n`);
    process.stdout.write(
      `prompts.lock.json atualizado: ${assembled.size} agentes${hasLexiconLock ? '; lexicon.lock.json atualizado' : ''}.\n`,
    );
    return;
  }
  const problems = checkLock(assembled, before).map((p) => p.message);
  if (hasLexiconLock) {
    const locked = JSON.parse(readFileSync(lexiconLock, 'utf8')) as Record<string, string>;
    const now = lexiconSourceHashes();
    for (const path of Object.keys(now)) {
      if (now[path] !== locked[path]) {
        problems.push(
          `${path} mudou: revise o léxico do Auditor (src/audit/lexicon.ts) e o corpus antes de atualizar o lock`,
        );
      }
    }
  }
  if (problems.length > 0) throw new Error(`fora do lock:\n  - ${problems.join('\n  - ')}`);
  process.stdout.write(`Prompts e léxico conferem com os locks: ${assembled.size} agentes.\n`);
}

/**
 * `eval <agente>` (M11; ADR-049 §5; T-1107): os casos de regressão do agente (`agent_eval_cases`) com o prompt de hoje (a base + as revisões
 * aplicadas) e o MODELO DE VERDADE. Roda no contêiner dos agentes (a chave da Anthropic só existe lá) e só à mão: nunca na CI (INV-013). Sai com
 * código 1 se algum caso falhar.
 */
async function evaluate(): Promise<void> {
  const agent = process.argv[3];
  const config = loadAgentsConfig();
  if (config.connectorsMode !== 'real' || !config.anthropicApiKey) {
    throw new Error(
      'o eval usa o modelo de verdade: rode no contêiner dos agentes com CONNECTORS_MODE=real e a chave da Anthropic',
    );
  }
  const prompts = assembleAll();
  const base = agent ? prompts.get(agent as never) : undefined;
  if (!base) throw new Error(`agente desconhecido: ${agent ?? '(nenhum)'}; use A0 a A9`);
  const settings =
    (config.agents as Record<string, AgentSettings | undefined>)[base.agent] ?? config.agents.A1;
  const runner = new SdkAgentRunner({
    sdk: await loadSdk(),
    apiKey: config.anthropicApiKey,
  });
  const pool = createPool(config.databaseUrl, { max: 2, applicationName: 'alfred-cli-eval' });
  try {
    const root = resourceRoot();
    const report = await runAgentEval(pool, base, new ModelCaseJudge(runner, settings), (path) =>
      existsSync(`${root}/${path}`) ? readFileSync(`${root}/${path}`, 'utf8') : null,
    );
    const failed = report.results.filter((r) => !r.passed);
    const lines = [
      `${report.agent} · prompt ${report.promptVersion.slice(0, 12)} · ${report.results.length} casos`,
      ...report.results.map(
        (r) =>
          `${r.passed ? 'ok   ' : 'FALHA'} ${r.caseId} · ${r.input.slice(0, 80)}${r.passed ? '' : ` · ${r.detail}`}`,
      ),
    ];
    process.stdout.write(`${lines.join('\n')}\n`);
    if (failed.length > 0) throw new Error(`${failed.length} caso(s) voltaram a falhar`);
  } finally {
    await pool.end();
  }
}

const commands: Record<string, () => Promise<void>> = {
  bootstrap,
  invite,
  migrate,
  prompts,
  eval: evaluate,
};

/** Os segredos que este processo conhece, para nenhuma mensagem de erro (de biblioteca, do banco) os repetir. */
function knownSecrets(): string[] {
  const secrets: string[] = [];
  for (const [key, value] of Object.entries(process.env)) {
    if (!value) continue;
    if (
      key === 'SESSION_SECRET' ||
      key === 'SHOPIFY_CLIENT_SECRET' ||
      key === 'SHOPIFY_TOKEN_READ' ||
      key === 'ULTRAVOX_API_KEY' ||
      key === 'EVOLUTION_WEBHOOK_SECRET' ||
      key === 'ANTHROPIC_API_KEY' ||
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
