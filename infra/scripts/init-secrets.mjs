#!/usr/bin/env node
/**
 * Gera segredos ALEATÓRIOS para o ambiente LOCAL e de testes (nunca para staging ou produção, que usam sops/age:
 * veja infra/secrets/README.md). Cria um arquivo .env por processo, cada um com SÓ o que aquele processo recebe
 * (IMPLEMENTATION.md §4.2): o api não vê a senha do administrador, o scheduler não vê a do api, e nenhum deles
 * recebe credencial de escrita de plataforma (INV-001). Nem o executor, aqui: local e testes rodam com conectores falsos, e a
 * loja, o WhatsApp, o provedor de vídeo e o armazenamento falsos têm as chaves deles dentro do código (ADR-037); as credenciais de
 * escrita de verdade só existem no `executor.env` cifrado com sops (infra/secrets/README.md), nunca neste gerador.
 *
 *   node infra/scripts/init-secrets.mjs                    # cria infra/secrets/*.env (não sobrescreve nada)
 *   node infra/scripts/init-secrets.mjs --dir /tmp/x       # em outra pasta
 *   node infra/scripts/init-secrets.mjs --force            # recria tudo (troca as senhas: apague o volume do banco)
 */
import { generateKeyPairSync, randomBytes } from 'node:crypto';
import { existsSync, mkdirSync, writeFileSync } from 'node:fs';
import { join, resolve } from 'node:path';
import { parseArgs } from 'node:util';

const { values } = parseArgs({
  options: {
    dir: { type: 'string', default: join(import.meta.dirname, '..', 'secrets') },
    force: { type: 'boolean', default: false },
  },
});

const dir = resolve(values.dir);
mkdirSync(dir, { recursive: true });

/** base64url: só letras, números, "-" e "_", então cabe numa URL de conexão sem escape. */
const secret = (bytes = 32) => randomBytes(bytes).toString('base64url');

const roles = ['api_rw', 'agents_rw', 'executor_rw', 'scheduler_rw'];
const password = Object.fromEntries(roles.map((role) => [role, secret()]));
const adminPassword = secret();
const database = 'homefy';
const url = (user, pass) => `postgres://${user}:${pass}@postgres:5432/${database}`;

const common = [
  'NODE_ENV=production',
  'ALFRED_ENV=local',
  'CONNECTORS_MODE=fake',
  'LOG_LEVEL=info',
];

/** A Shopify falsa de rede (ADR-037; infra/compose.fake.yml): quem lê ou escreve na loja a encontra neste endereço. */
const FAKE_SHOPIFY_URL = 'http://fake-shopify:4010';
/** A Evolution falsa de rede (ADR-039): o executor (que envia) a encontra neste endereço, e o "celular do dono" responde por ela. */
const FAKE_EVOLUTION_URL = 'http://fake-evolution:4020';
/** A Ultravox falsa de rede (ADR-040): o api cria as chamadas nela, e ela chama as ferramentas de voz do api. */
const FAKE_ULTRAVOX_URL = 'http://fake-ultravox:4030';
/** O provedor de vídeo falso de rede (ADR-041, ponto 14): o executor (o X5) pede, consulta e baixa o vídeo por ele, com os protocolos da Kling e do Veo. */
const FAKE_VIDEO_URL = 'http://fake-video:4040';
/**
 * O R2 falso de rede (ADR-041, ponto 14): o executor guarda o vídeo nele e o api o lê (o proxy do vídeo), cada um com o seu par de chaves,
 * que são constantes do código da falsa. O bucket também é o padrão do código nos três (`homefy-videos-fake`): nenhum deles o declara aqui.
 */
const FAKE_R2_URL = 'http://fake-r2:4050';
/** O WinningHunter falso de rede (ADR-044 §4): o `alfred-agents` (o único com a credencial de leitura, G-158) busca produtos e anúncios por ele. */
const FAKE_WINNINGHUNTER_URL = 'http://fake-winninghunter:4060';
/**
 * A Meta falsa de rede (ADR-047 ponto 3): fala o MCP de verdade. O `alfred-scheduler` ingere por ela (token de LEITURA, constante do código da
 * falsa) e o `alfred-executor` cria rascunhos pausados (token de ESCRITA, também constante). Nenhum token de verdade nasce aqui (INV-008).
 */
const FAKE_META_URL = 'http://fake-meta:4070';
/** A conta de anúncios da Meta falsa (a conta de fábrica dela, em dólar). */
const FAKE_META_ACCOUNT = 'act_1000000000001';
/**
 * O client secret com que o api confere a assinatura dos webhooks da Shopify. A loja falsa assina com ESTE mesmo valor o
 * webhook que entrega depois de uma escrita, como a Shopify faz: por isso ele entra no api.env e no fake-shopify.env.
 */
const shopifyClientSecret = secret(32);
/**
 * O segredo com que o api confere o webhook do WhatsApp (o cabeçalho `X-Evolution-Secret`). A Evolution falsa entrega o que o
 * "celular do dono" manda com ESTE mesmo valor, como a de verdade faz com o que o dono configura no webhook da instância.
 */
const evolutionWebhookSecret = secret(32);

/**
 * O cofre de credenciais do Painel (M7; ADR-045): um par de chaves X25519 por processo que decifra. A PÚBLICA vai no api.env (só cifra); a
 * PRIVADA vai só no .env do próprio processo (INV-001). Mesmo formato de `infra/scripts/vault-keygen.mjs` e de `apps/alfred/src/security/vault.ts`.
 * Em local e testes o vigia do cofre só AVISA quando algo muda (`VAULT_ON_CHANGE=log`): encerrar o processo é do supervisor de produção.
 */
const vaultPair = () => {
  const { publicKey, privateKey } = generateKeyPairSync('x25519');
  return {
    publicKey: publicKey
      .export({ format: 'der', type: 'spki' })
      .subarray(-32)
      .toString('base64url'),
    privateKey: privateKey
      .export({ format: 'der', type: 'pkcs8' })
      .subarray(-32)
      .toString('base64url'),
  };
};
const vault = { executor: vaultPair(), agents: vaultPair(), scheduler: vaultPair() };

/** nome do arquivo → linhas. Cada processo recebe só o que usa. */
const files = {
  'postgres.env': [
    'POSTGRES_USER=postgres',
    `POSTGRES_PASSWORD=${adminPassword}`,
    `POSTGRES_DB=${database}`,
  ],
  'migrate.env': [
    ...common.filter((line) => !line.startsWith('CONNECTORS_MODE')),
    `MIGRATE_DATABASE_URL=${url('postgres', adminPassword)}`,
    ...roles.map((role) => `DB_PASSWORD_${role.toUpperCase()}=${password[role]}`),
  ],
  'api.env': [
    ...common,
    'HOST=0.0.0.0',
    'PORT=3001',
    `DATABASE_URL=${url('api_rw', password.api_rw)}`,
    'ALFRED_PUBLIC_URL=http://localhost:3001',
    'JARVIS_ORIGIN=http://localhost:3000',
    'WEBAUTHN_RP_ID=localhost',
    `SESSION_SECRET=${secret(48)}`,
    // Assina os webhooks da Shopify FALSA nos testes (a loja real tem o dela, cifrado com sops).
    `SHOPIFY_CLIENT_SECRET=${shopifyClientSecret}`,
    // O WhatsApp e a voz FALSOS (M4): o api só RECEBE do WhatsApp (o segredo do webhook) e cria as chamadas de voz na Ultravox falsa.
    // O número do dono é o da Evolution falsa (o padrão de desenvolvimento) e não há chave da Ultravox: nada de verdade aqui.
    `EVOLUTION_WEBHOOK_SECRET=${evolutionWebhookSecret}`,
    `ULTRAVOX_FAKE_URL=${FAKE_ULTRAVOX_URL}`,
    // O vídeo (M5): o api só LÊ o arquivo, pelo proxy `GET /api/creatives/:id/media`, no R2 falso. Sem chave de verdade aqui.
    `R2_ENDPOINT=${FAKE_R2_URL}`,
    // O cofre (M7): só as chaves PÚBLICAS, para cifrar o que o dono digita na tela Conexões. A API não consegue decifrar.
    `VAULT_PUBLIC_KEY_EXECUTOR=${vault.executor.publicKey}`,
    `VAULT_PUBLIC_KEY_AGENTS=${vault.agents.publicKey}`,
    `VAULT_PUBLIC_KEY_SCHEDULER=${vault.scheduler.publicKey}`,
  ],
  'scheduler.env': [
    ...common,
    `DATABASE_URL=${url('scheduler_rw', password.scheduler_rw)}`,
    `SHOPIFY_FAKE_URL=${FAKE_SHOPIFY_URL}`,
    // Os ativos da página (M5b): o provedor de imagem FALSO, de processo; o motor só planeja imagem com ele e com os tetos do dono.
    'IMAGE_PROVIDER=fake',
    // Os anúncios (M6): a ingestão lê a Meta FALSA com o token de leitura dela. Nenhum token de verdade aqui.
    `META_MCP_FAKE_URL=${FAKE_META_URL}`,
    `META_AD_ACCOUNT_ID=${FAKE_META_ACCOUNT}`,
    // O cofre (M7): a chave PRIVADA só deste processo (abre o que é do agendador) e o vigia que só avisa quando o cofre muda.
    `VAULT_PRIVATE_KEY_SCHEDULER=${vault.scheduler.privateKey}`,
    'VAULT_ON_CHANGE=log',
  ],
  // O alfred-agents (M2) conecta como agents_rw. Local e nos testes roda em modo falso: não há chave da Anthropic aqui.
  // A descoberta (M5a) busca no WinningHunter FALSO, só de leitura: nenhuma chave de verdade nasce aqui.
  'agents.env': [
    ...common,
    `DATABASE_URL=${url('agents_rw', password.agents_rw)}`,
    `WINNINGHUNTER_FAKE_URL=${FAKE_WINNINGHUNTER_URL}`,
    // O cofre (M7): a chave PRIVADA só deste processo (abre o que é dos agentes) e o vigia que só avisa quando o cofre muda.
    `VAULT_PRIVATE_KEY_AGENTS=${vault.agents.privateKey}`,
    'VAULT_ON_CHANGE=log',
  ],
  // O executor (M3) conecta como executor_rw e escreve na loja FALSA, no WhatsApp FALSO e no vídeo FALSO: nenhuma variável de escrita nasce aqui
  // (INV-001). A Kling é o provedor padrão (`default_provider` em knowledge/ops/creatives.yaml); com ele o X5 só gera depois de o dono
  // confirmar a licença (P3), e o e2e faz isso numa cópia dos recursos (infra/compose.e2e.yml).
  'executor.env': [
    ...common,
    `DATABASE_URL=${url('executor_rw', password.executor_rw)}`,
    `SHOPIFY_FAKE_URL=${FAKE_SHOPIFY_URL}`,
    `EVOLUTION_FAKE_URL=${FAKE_EVOLUTION_URL}`,
    // A Dreamina (M11, ADR-050) junto da Kling: a CLI FALSA (a de verdade gastaria créditos, INV-013), com a sessão no volume privado.
    'VIDEO_PROVIDER=kling,dreamina',
    `VIDEO_FAKE_URL=${FAKE_VIDEO_URL}`,
    'DREAMINA_CLI=/app/dist/main.fake-dreamina.js',
    'DREAMINA_HOME=/var/lib/dreamina',
    'DREAMINA_FAKE_CREDITS=100000',
    `R2_ENDPOINT=${FAKE_R2_URL}`,
    // A imagem da página (M5b): o provedor FALSO de processo, no mesmo `fake-r2` do vídeo.
    'IMAGE_PROVIDER=fake',
    // Os anúncios (M6): o X2 cria rascunhos PAUSADOS na Meta FALSA. Nenhuma variável de escrita de verdade nasce aqui (INV-001).
    `META_MCP_FAKE_URL=${FAKE_META_URL}`,
    `META_AD_ACCOUNT_ID=${FAKE_META_ACCOUNT}`,
    // O cofre (M7): a chave PRIVADA só deste processo. Abre as credenciais de ESCRITA que o dono conectar, por isso é tratada como uma
    // delas (INV-001); o vigia só avisa quando o cofre muda.
    `VAULT_PRIVATE_KEY_EXECUTOR=${vault.executor.privateKey}`,
    'VAULT_ON_CHANGE=log',
  ],
  // A loja falsa (infra/compose.fake.yml): escuta na rede do Compose e entrega os webhooks ao alfred-api, assinados.
  'fake-shopify.env': [
    'NODE_ENV=production',
    'ALFRED_ENV=local',
    'CONNECTORS_MODE=fake',
    'LOG_LEVEL=info',
    'HOST=0.0.0.0',
    'PORT=4010',
    'FAKE_SHOPIFY_WEBHOOK_URL=http://alfred-api:3001',
    `FAKE_SHOPIFY_WEBHOOK_SECRET=${shopifyClientSecret}`,
  ],
  // A Evolution falsa (infra/compose.fake.yml): escuta na rede do Compose e entrega o que o "celular do dono" manda ao alfred-api, com o segredo.
  'fake-evolution.env': [
    'NODE_ENV=production',
    'ALFRED_ENV=local',
    'CONNECTORS_MODE=fake',
    'LOG_LEVEL=info',
    'HOST=0.0.0.0',
    'PORT=4020',
    'FAKE_EVOLUTION_WEBHOOK_URL=http://alfred-api:3001',
    `FAKE_EVOLUTION_WEBHOOK_SECRET=${evolutionWebhookSecret}`,
  ],
  // A Ultravox falsa (infra/compose.fake.yml): faz o papel do modelo e chama as ferramentas de voz no alfred-api, pela rede do Compose.
  'fake-ultravox.env': [
    'NODE_ENV=production',
    'ALFRED_ENV=local',
    'CONNECTORS_MODE=fake',
    'LOG_LEVEL=info',
    'HOST=0.0.0.0',
    'PORT=4030',
    'FAKE_ULTRAVOX_TOOLS_URL=http://alfred-api:3001',
  ],
  // O provedor de vídeo falso (infra/compose.fake.yml): escuta na rede do Compose; não fala com o banco nem com o api.
  'fake-video.env': [
    'NODE_ENV=production',
    'ALFRED_ENV=local',
    'CONNECTORS_MODE=fake',
    'LOG_LEVEL=info',
    'HOST=0.0.0.0',
    'PORT=4040',
  ],
  // O R2 falso (infra/compose.fake.yml): escuta na rede do Compose; as chaves de escrita e de leitura que confere são constantes do código dele.
  'fake-r2.env': [
    'NODE_ENV=production',
    'ALFRED_ENV=local',
    'CONNECTORS_MODE=fake',
    'LOG_LEVEL=info',
    'HOST=0.0.0.0',
    'PORT=4050',
  ],
  // O WinningHunter falso (infra/compose.fake.yml): escuta na rede do Compose; não fala com o banco nem guarda chave de verdade.
  'fake-winninghunter.env': [
    'NODE_ENV=production',
    'ALFRED_ENV=local',
    'CONNECTORS_MODE=fake',
    'LOG_LEVEL=info',
    'HOST=0.0.0.0',
    'PORT=4060',
  ],
  // A Meta falsa (infra/compose.fake.yml): escuta na rede do Compose; não fala com o banco nem guarda token de verdade.
  'fake-meta.env': [
    'NODE_ENV=production',
    'ALFRED_ENV=local',
    'CONNECTORS_MODE=fake',
    'LOG_LEVEL=info',
    'HOST=0.0.0.0',
    'PORT=4070',
  ],
  'jarvis.env': ['ALFRED_INTERNAL_URL=http://alfred-api:3001'],
};

const created = [];
const kept = [];
for (const [name, lines] of Object.entries(files)) {
  const path = join(dir, name);
  if (existsSync(path) && !values.force) {
    kept.push(name);
    continue;
  }
  // 0600: segredo só do dono do arquivo.
  writeFileSync(path, `${lines.join('\n')}\n`, { mode: 0o600 });
  created.push(name);
}

// Nunca imprime valores.
if (created.length > 0) process.stdout.write(`Criados em ${dir}: ${created.join(', ')}\n`);
if (kept.length > 0) {
  process.stdout.write(
    `Mantidos (já existiam): ${kept.join(', ')}. Use --force para recriar todos de uma vez.\n`,
  );
}
if (kept.length > 0 && created.length > 0) {
  process.stderr.write(
    'ATENÇÃO: arquivos novos e antigos misturados têm senhas que não combinam entre si. Apague a pasta ou use --force.\n',
  );
  process.exitCode = 1;
}
